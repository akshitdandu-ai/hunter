import { z } from 'zod';
import { sql, type Sql } from '../db';
import { STAGES, TRACKING_STATUSES } from '../domain';
import { domainOf, normalizeCompanyName, stripHtml, truncate } from '../lib/text';
import { classifyCompanyHeuristic } from '../ai/heuristics';
import { companyClassificationSchema } from '../ai/schemas';
import { createHttpClient } from '../connectors/http';
import { fuzzyMatchCompany } from '../ingestion/entity-match';
import { runAi } from './ai';
import { detectAts } from '../connectors/ats';

export const companyInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().trim().max(500).optional().nullable(),
  linkedin_url: z.string().trim().max(500).optional().nullable(),
  careers_url: z.string().trim().max(500).optional().nullable(),
  description: z.string().max(5000).optional().nullable(),
  product_description: z.string().max(5000).optional().nullable(),
  business_model: z.string().max(500).optional().nullable(),
  target_customers: z.string().max(500).optional().nullable(),
  positioning: z.string().max(1000).optional().nullable(),
  gtm_model: z.string().max(500).optional().nullable(),
  hq_city: z.string().max(100).optional().nullable(),
  hq_country: z.string().max(100).optional().nullable(),
  locations: z.array(z.string()).optional(),
  founded_year: z.number().int().min(1900).max(2100).optional().nullable(),
  stage: z.enum(STAGES).optional(),
  employee_count: z.number().int().min(0).optional().nullable(),
  employee_size_range: z.string().max(50).optional().nullable(),
  status: z.enum(['operating', 'shut_down', 'acquired', 'unknown']).optional(),
  tracking_status: z.enum(TRACKING_STATUSES).optional(),
  notes: z.string().max(10000).optional().nullable(),
  data_origin: z.enum(['manual', 'import', 'discovered', 'ai_suggested']).optional(),
  discovered_via: z.string().optional().nullable(),
  discovery_reason: z.string().max(2000).optional().nullable(),
  recommended_tracking: z.enum(['watchlist', 'tracking', 'priority', 'reject']).optional().nullable(),
  category_ids: z.array(z.string().uuid()).optional(),
  list_ids: z.array(z.string().uuid()).optional(),
});
export type CompanyInput = z.infer<typeof companyInputSchema>;

export const companyPatchSchema = companyInputSchema.partial();

const COLS = ['name', 'website', 'linkedin_url', 'careers_url', 'description', 'product_description', 'business_model', 'target_customers', 'positioning', 'gtm_model', 'hq_city', 'hq_country', 'founded_year', 'stage', 'employee_count', 'employee_size_range', 'status', 'tracking_status', 'notes', 'data_origin', 'discovered_via', 'discovery_reason', 'recommended_tracking'] as const;

const normUrl = (u?: string | null) => (u && u.trim() ? (/^https?:\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`) : null);

export interface CreateResult { id: string; created: boolean; matchedBy?: 'domain' | 'name' | 'fuzzy' }

/** Finds an existing company (domain → normalised name → fuzzy) or null. */
export async function findExistingCompany(db: Sql, input: { name: string; website?: string | null }): Promise<{ id: string; by: 'domain' | 'name' | 'fuzzy' } | null> {
  const domain = domainOf(input.website);
  if (domain) { const [r] = await db`select id from companies where domain = ${domain}`; if (r) return { id: r.id, by: 'domain' }; }
  const n = normalizeCompanyName(input.name);
  const [r2] = await db`select id from companies where normalized_name = ${n}`;
  if (r2) return { id: r2.id, by: 'name' };
  const fz = await fuzzyMatchCompany(db, input.name);
  return fz ? { id: fz.id, by: 'fuzzy' } : null;
}

export async function createCompany(raw: CompanyInput, db: Sql = sql()): Promise<CreateResult> {
  const input = companyInputSchema.parse(raw);
  const website = normUrl(input.website);
  const existing = await findExistingCompany(db, { name: input.name, website });
  if (existing) return { id: existing.id, created: false, matchedBy: existing.by };

  const domain = domainOf(website);
  const prov: Record<string, unknown> = {};
  const origin = input.data_origin ?? 'manual';
  // Everything a human typed is "as given"; discovered values are explicitly unverified.
  for (const k of ['website', 'description', 'hq_city', 'stage'] as const) if (input[k]) prov[k] = { verified: origin === 'manual' || origin === 'import', source: origin };
  const [row] = await db`insert into companies (name, normalized_name, domain, website, linkedin_url, careers_url, description, product_description, business_model, target_customers, positioning, gtm_model,
      hq_city, hq_country, locations, founded_year, stage, employee_count, employee_size_range, status, tracking_status, notes, data_origin, discovered_via, discovery_reason, recommended_tracking, field_provenance)
    values (${input.name}, ${normalizeCompanyName(input.name)}, ${domain}, ${website}, ${normUrl(input.linkedin_url)}, ${normUrl(input.careers_url)}, ${input.description ?? null}, ${input.product_description ?? null},
      ${input.business_model ?? null}, ${input.target_customers ?? null}, ${input.positioning ?? null}, ${input.gtm_model ?? null}, ${input.hq_city ?? null}, ${input.hq_country ?? 'India'}, ${input.locations ?? (input.hq_city ? [input.hq_city] : [])},
      ${input.founded_year ?? null}, ${input.stage ?? 'unknown'}, ${input.employee_count ?? null}, ${input.employee_size_range ?? null}, ${input.status ?? 'unknown'}, ${input.tracking_status ?? 'tracking'}, ${input.notes ?? null},
      ${origin}, ${input.discovered_via ?? null}, ${input.discovery_reason ?? null}, ${input.recommended_tracking ?? null}, ${db.json(prov as never)})
    returning id`;
  const id = row.id as string;
  await ensureAutoSources(db, id, website, normUrl(input.careers_url));
  if (input.category_ids?.length) await setCompanyCategories(id, input.category_ids, 'manual', db);
  else await autoCategorize(id, `${input.name} ${input.description ?? ''} ${input.product_description ?? ''}`, db);
  for (const l of input.list_ids ?? []) await db`insert into company_list_members (list_id, company_id) values (${l}, ${id}) on conflict do nothing`;
  return { id, created: true };
}

/** A company's website and careers URL automatically become monitoring targets (the user can disable them). */
export async function ensureAutoSources(db: Sql, companyId: string, website: string | null, careersUrl: string | null) {
  if (website) await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${companyId}, 'website_feed', ${website}, ${website}, 'autodetected') on conflict do nothing`;
  if (careersUrl) {
    const ats = detectAts(careersUrl);
    if (ats) await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${companyId}, ${ats.sourceKey}, ${ats.identifier}, ${careersUrl}, 'autodetected') on conflict do nothing`;
    else await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${companyId}, 'careers_page', ${careersUrl}, ${careersUrl}, 'autodetected') on conflict do nothing`;
  }
}

export async function autoCategorize(companyId: string, text: string, db: Sql = sql()) {
  const cats = await db`select id, name, keywords from categories where active`;
  const res = classifyCompanyHeuristic(text, cats.map((c) => ({ name: c.name, keywords: c.keywords })));
  if (!res.matched.length) return [];
  const top = res.matched.slice(0, 3);
  for (const [i, m] of top.entries()) {
    const c = cats.find((x) => x.name === m.name)!;
    await db`insert into company_category_links (company_id, category_id, is_primary, origin) values (${companyId}, ${c.id}, ${i === 0}, 'classifier') on conflict do nothing`;
  }
  return top.map((t) => t.name);
}

export async function setCompanyCategories(companyId: string, ids: string[], origin: 'manual' | 'classifier' | 'ai' = 'manual', db: Sql = sql()) {
  await db`delete from company_category_links where company_id = ${companyId}`;
  for (const [i, c] of ids.entries()) await db`insert into company_category_links (company_id, category_id, is_primary, origin) values (${companyId}, ${c}, ${i === 0}, ${origin}) on conflict do nothing`;
}

export async function updateCompany(id: string, raw: z.infer<typeof companyPatchSchema>, db: Sql = sql()) {
  const patch = companyPatchSchema.parse(raw);
  const sets: Record<string, unknown> = {};
  for (const c of COLS) if (c in patch) sets[c] = (patch as Record<string, unknown>)[c];
  for (const k of ['website', 'linkedin_url', 'careers_url'] as const) if (k in sets) sets[k] = normUrl(sets[k] as string | null);
  if ('name' in sets) sets.normalized_name = normalizeCompanyName(String(sets.name));
  if ('website' in sets) sets.domain = domainOf(sets.website as string | null);
  if ('locations' in patch) sets.locations = patch.locations;
  // A human edit marks the field as verified-by-user.
  const [cur] = await db`select field_provenance from companies where id = ${id}`;
  if (!cur) return null;
  const prov = { ...(cur.field_provenance as Record<string, unknown>) };
  for (const k of Object.keys(sets)) if (['website', 'description', 'hq_city', 'stage', 'employee_count', 'founded_year'].includes(k)) prov[k] = { verified: true, source: 'user' };
  sets.field_provenance = db.json(prov as never);
  if (Object.keys(sets).length) await db`update companies set ${db(sets as never)} where id = ${id}`;
  if (patch.category_ids) await setCompanyCategories(id, patch.category_ids, 'manual', db);
  if (patch.list_ids) {
    await db`delete from company_list_members where company_id = ${id}`;
    for (const l of patch.list_ids) await db`insert into company_list_members (list_id, company_id) values (${l}, ${id}) on conflict do nothing`;
  }
  const [after] = await db`select website, careers_url from companies where id = ${id}`;
  await ensureAutoSources(db, id, after.website, after.careers_url);
  return getCompanyBasic(id, db);
}

export async function getCompanyBasic(id: string, db: Sql = sql()) {
  const [c] = await db`select * from companies where id = ${id}`;
  return c ?? null;
}

export async function deleteCompany(id: string, db: Sql = sql()) {
  const r = await db`delete from companies where id = ${id}`;
  return r.count > 0;
}

export interface CompanyFilters {
  q?: string; tracking?: string[]; stage?: string[]; category?: string; list?: string; city?: string; minFit?: number;
  sort?: 'fit' | 'name' | 'activity' | 'created'; limit?: number; offset?: number; includeArchived?: boolean;
}

export async function listCompanies(f: CompanyFilters = {}, db: Sql = sql()) {
  const limit = Math.min(f.limit ?? 50, 200); const offset = f.offset ?? 0;
  const where = [db`true`];
  if (f.q) where.push(db`(c.search @@ websearch_to_tsquery('english', ${f.q}) or c.normalized_name ilike ${'%' + normalizeCompanyName(f.q) + '%'})`);
  if (f.tracking?.length) where.push(db`c.tracking_status = any(${f.tracking})`);
  else if (!f.includeArchived) where.push(db`c.tracking_status not in ('archived','rejected','pending_review')`);
  if (f.stage?.length) where.push(db`c.stage = any(${f.stage})`);
  if (f.city) where.push(db`(c.hq_city ilike ${f.city} or ${f.city} ilike any(c.locations))`);
  if (f.minFit !== undefined) where.push(db`c.fit_score >= ${f.minFit}`);
  if (f.category) where.push(db`exists (select 1 from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id and (k.id::text = ${f.category} or k.slug = ${f.category}))`);
  if (f.list) where.push(db`exists (select 1 from company_list_members m where m.company_id = c.id and m.list_id::text = ${f.list})`);
  const w = where.reduce((a, b) => db`${a} and ${b}`);
  const order = f.sort === 'name' ? db`c.name asc` : f.sort === 'activity' ? db`c.last_activity_at desc nulls last` : f.sort === 'created' ? db`c.created_at desc` : db`c.fit_score desc nulls last, c.name asc`;
  const rows = await db`
    select c.*,
      coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name, 'tier', k.tier, 'primary', l.is_primary) order by l.is_primary desc) from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id), '[]') as categories,
      coalesce((select json_agg(json_build_object('id', cl.id, 'name', cl.name, 'color', cl.color)) from company_list_members m join company_lists cl on cl.id = m.list_id where m.company_id = c.id), '[]') as lists,
      (select count(*)::int from jobs j where j.company_id = c.id and j.status = 'open' and j.duplicate_of is null and not j.excluded) as open_roles,
      (select max(score) from opportunities o where o.company_id = c.id and o.status <> 'dismissed') as best_opportunity_score
    from companies c where ${w} order by ${order} limit ${limit} offset ${offset}`;
  const [{ n }] = await db`select count(*)::int as n from companies c where ${w}`;
  return { rows, total: n as number };
}

export async function getCompany(id: string, db: Sql = sql()) {
  const [c] = await db`select * from companies where id = ${id}`;
  if (!c) return null;
  const [categories, lists, funding, sources, contacts, activities, signals, jobs, opportunities, notes] = await Promise.all([
    db`select k.id, k.name, k.tier, l.is_primary as "primary", l.origin from company_category_links l join categories k on k.id = l.category_id where l.company_id = ${id} order by l.is_primary desc`,
    db`select cl.id, cl.name, cl.color from company_list_members m join company_lists cl on cl.id = m.list_id where m.company_id = ${id}`,
    db`select * from company_funding where company_id = ${id} order by announced_on desc nulls last`,
    db`select * from company_sources where company_id = ${id} order by source_key`,
    db`select * from contacts where company_id = ${id} order by is_leadership desc, name`,
    db`select id, title, url, source_key, source_type, published_at, category, ai_summary, signal_type, relevance_score, reviewed from activities where company_id = ${id} and duplicate_of is null order by published_at desc nulls last limit 25`,
    db`select * from signals where company_id = ${id} and not dismissed order by occurred_at desc limit 40`,
    db`select id, title, location_raw, url, posted_at, score, seniority, role_tier, excluded, exclusion_reason, user_status, status from jobs where company_id = ${id} and duplicate_of is null order by status = 'open' desc, score desc nulls last limit 50`,
    db`select id, kind, title, score, band, evidence_level, status, confidence_level from opportunities where company_id = ${id} order by score desc`,
    db`select count(*)::int as n from outreach_messages where company_id = ${id}`,
  ]);
  return { ...c, categories, lists, funding, sources, contacts, activities, signals, jobs, opportunities, outreach_count: notes[0].n };
}

// ───────────────────────── lists / categories / sources / funding ─────────────────────────

export const listLists = (db: Sql = sql()) => db`select l.*, (select count(*)::int from company_list_members m where m.list_id = l.id) as size from company_lists l order by l.name`;
export const createList = async (name: string, description?: string, color?: string, db: Sql = sql()) => (await db`insert into company_lists (name, description, color) values (${name}, ${description ?? null}, ${color ?? null}) on conflict (name) do update set description = excluded.description returning *`)[0];
export const deleteList = (id: string, db: Sql = sql()) => db`delete from company_lists where id = ${id}`;
export const addToList = (listId: string, companyId: string, db: Sql = sql()) => db`insert into company_list_members (list_id, company_id) values (${listId}, ${companyId}) on conflict do nothing`;
export const removeFromList = (listId: string, companyId: string, db: Sql = sql()) => db`delete from company_list_members where list_id = ${listId} and company_id = ${companyId}`;

export const listCategories = (db: Sql = sql()) => db`select k.*, (select count(*)::int from company_category_links l where l.category_id = k.id) as company_count from categories k order by k.sort_order, k.name`;
export async function upsertCategory(c: { id?: string; name: string; tier?: 'primary' | 'secondary'; keywords?: string[]; active?: boolean }, db: Sql = sql()) {
  const slug = c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (c.id) return (await db`update categories set name = ${c.name}, slug = ${slug}, tier = ${c.tier ?? 'primary'}, keywords = ${c.keywords ?? []}, active = ${c.active ?? true} where id = ${c.id} returning *`)[0];
  return (await db`insert into categories (name, slug, tier, keywords, active, sort_order) values (${c.name}, ${slug}, ${c.tier ?? 'primary'}, ${c.keywords ?? []}, ${c.active ?? true}, 999) on conflict (slug) do update set name = excluded.name, keywords = excluded.keywords, tier = excluded.tier, active = excluded.active returning *`)[0];
}
export const deleteCategory = (id: string, db: Sql = sql()) => db`delete from categories where id = ${id}`;

export async function addSource(companyId: string, sourceKey: string, identifier: string, url?: string | null, db: Sql = sql()) {
  const [r] = await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${companyId}, ${sourceKey}, ${identifier}, ${url ?? null}, 'manual')
    on conflict (company_id, source_key, identifier) do update set enabled = true returning *`;
  return r;
}
export const removeSource = (id: string, db: Sql = sql()) => db`delete from company_sources where id = ${id}`;
export const toggleSource = (id: string, enabled: boolean, db: Sql = sql()) => db`update company_sources set enabled = ${enabled} where id = ${id}`;

export interface FundingInput { round: string; amount_usd?: number | null; amount_text?: string | null; announced_on?: string | null; investors?: string[]; lead_investor?: string | null; source_url?: string | null; activity_id?: string | null; verified?: boolean; confidence?: number | null }
export async function addFunding(companyId: string, f: FundingInput, db: Sql = sql()) {
  const [r] = await db`insert into company_funding (company_id, round, amount_usd, amount_text, announced_on, investors, lead_investor, source_url, activity_id, verified, confidence)
    values (${companyId}, ${f.round}, ${f.amount_usd ?? null}, ${f.amount_text ?? null}, ${f.announced_on ?? null}, ${f.investors ?? []}, ${f.lead_investor ?? null}, ${f.source_url ?? null}, ${f.activity_id ?? null}, ${f.verified ?? false}, ${f.confidence ?? null})
    on conflict (company_id, round, (coalesce(announced_on, '1900-01-01'::date))) do update set
      investors = (select array(select distinct unnest(company_funding.investors || excluded.investors))),
      amount_usd = coalesce(company_funding.amount_usd, excluded.amount_usd), amount_text = coalesce(company_funding.amount_text, excluded.amount_text),
      lead_investor = coalesce(company_funding.lead_investor, excluded.lead_investor), verified = company_funding.verified or excluded.verified
    returning *`;
  // Stage follows the most advanced reported round — but only if the stage is unknown or earlier (never silently downgrade a user-set stage).
  const stageFor: Record<string, string> = { pre_seed: 'pre_seed', seed: 'seed', series_a: 'series_a', series_b: 'series_b', series_c: 'series_c_plus', series_d_plus: 'series_c_plus' };
  const rank = ['unknown', 'bootstrapped', 'pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus'];
  const target = stageFor[f.round];
  if (target) {
    const [c] = await db`select stage, field_provenance from companies where id = ${companyId}`;
    const userSet = (c.field_provenance as Record<string, { source?: string }>)?.stage?.source === 'user';
    if (c && !userSet && rank.indexOf(target) > rank.indexOf(c.stage)) {
      const prov = { ...(c.field_provenance as object), stage: { verified: !!f.verified, source: f.source_url ?? 'funding news' } };
      await db`update companies set stage = ${target}, field_provenance = ${db.json(prov as never)} where id = ${companyId}`;
    }
  }
  return r;
}

// ───────────────────────── CSV import ─────────────────────────

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', company: 'name', 'company name': 'name', website: 'website', url: 'website', domain: 'website', linkedin: 'linkedin_url', 'linkedin url': 'linkedin_url', linkedin_url: 'linkedin_url',
  careers: 'careers_url', 'careers url': 'careers_url', careers_url: 'careers_url', city: 'hq_city', hq: 'hq_city', location: 'hq_city', hq_city: 'hq_city', stage: 'stage', description: 'description',
  notes: 'notes', industry: 'industry', category: 'industry', categories: 'industry', list: 'list', lists: 'list', status: 'tracking_status', tracking_status: 'tracking_status',
};
const STAGE_ALIASES: Record<string, string> = { 'pre-seed': 'pre_seed', preseed: 'pre_seed', seed: 'seed', 'series a': 'series_a', 'series b': 'series_b', 'series c': 'series_c_plus', 'series c+': 'series_c_plus', bootstrapped: 'bootstrapped', public: 'public' };

export interface ImportReport { created: number; skippedDuplicates: number; errors: { row: number; message: string }[]; ids: string[] }

export async function importCompaniesCsv(csv: string, db: Sql = sql()): Promise<ImportReport> {
  const rows = parseCsv(csv);
  const rep: ImportReport = { created: 0, skippedDuplicates: 0, errors: [], ids: [] };
  if (rows.length < 2) { rep.errors.push({ row: 0, message: 'CSV needs a header row and at least one company' }); return rep; }
  const header = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? null);
  if (!header.includes('name')) { rep.errors.push({ row: 1, message: 'Missing a "name" (or "company") column' }); return rep; }
  const cats = await db`select id, name from categories`;
  const lists = await db`select id, name from company_lists`;
  for (const [i, r] of rows.slice(1).entries()) {
    try {
      const rec: Record<string, string> = {};
      header.forEach((h, idx) => { if (h && r[idx]?.trim()) rec[h] = r[idx].trim(); });
      if (!rec.name) { rep.errors.push({ row: i + 2, message: 'Empty name' }); continue; }
      const stage = rec.stage ? (STAGE_ALIASES[rec.stage.toLowerCase()] ?? (STAGES as readonly string[]).includes(rec.stage) ? (STAGE_ALIASES[rec.stage.toLowerCase()] ?? rec.stage) : undefined) : undefined;
      const tracking = rec.tracking_status && (TRACKING_STATUSES as readonly string[]).includes(rec.tracking_status) ? rec.tracking_status : 'tracking';
      const catIds = (rec.industry ?? '').split(/[;|]/).map((s) => cats.find((c) => c.name.toLowerCase() === s.trim().toLowerCase())?.id).filter(Boolean) as string[];
      const listIds: string[] = [];
      for (const ln of (rec.list ?? '').split(/[;|]/).map((s) => s.trim()).filter(Boolean)) {
        let l = lists.find((x) => x.name.toLowerCase() === ln.toLowerCase());
        if (!l) { const [nl] = await db`insert into company_lists (name) values (${ln}) returning id, name`; l = nl; lists.push(nl); }
        listIds.push(l!.id);
      }
      const res = await createCompany({ name: rec.name, website: rec.website, linkedin_url: rec.linkedin_url, careers_url: rec.careers_url, hq_city: rec.hq_city, description: rec.description, notes: rec.notes, stage: stage as never, tracking_status: tracking as never, data_origin: 'import', category_ids: catIds.length ? catIds : undefined, list_ids: listIds }, db);
      if (res.created) { rep.created++; rep.ids.push(res.id); } else rep.skippedDuplicates++;
    } catch (e) { rep.errors.push({ row: i + 2, message: e instanceof Error ? e.message : String(e) }); }
  }
  return rep;
}

// ───────────────────────── enrichment from the company's own website ─────────────────────────

export interface Enrichment { updated: string[]; skipped: string | null; categories: string[]; source: 'ai' | 'heuristic' | null }

/** Reads the company's homepage (robots.txt respected), extracts facts it literally states, and fills only EMPTY fields. */
export async function enrichCompany(id: string, db: Sql = sql(), http = createHttpClient()): Promise<Enrichment> {
  const [c] = await db`select * from companies where id = ${id}`;
  if (!c) throw new Error('Company not found');
  if (!c.website) return { updated: [], skipped: 'No website on record', categories: [], source: null };
  let html: string; let finalUrl: string;
  try { ({ text: html, finalUrl } = await http.getText(c.website, { respectRobots: true, accept: 'text/html' })); }
  catch (e) { return { updated: [], skipped: `Could not read website: ${e instanceof Error ? e.message : e}`, categories: [], source: null }; }

  const meta = (name: string) => new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i').exec(html)?.[1] ?? new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${name}["']`, 'i').exec(html)?.[1];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const metaDesc = meta('description') ?? meta('og:description');
  const linkedin = /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/[A-Za-z0-9_%.-]+/i.exec(html)?.[0];
  const careers = /href=["']([^"']*(?:careers|jobs|join-us|work-with-us)[^"']*)["']/i.exec(html)?.[1];
  const ats = detectAts(html);
  const bodyText = truncate(stripHtml(html), 3500);

  const cats = await db`select name, keywords from categories where active`;
  const catNames = cats.map((x) => x.name);
  const text = `Title: ${title ?? ''}\nDescription: ${metaDesc ?? ''}\n\n${bodyText}`;
  const ai = await runAi({
    task: 'classify_company', targetType: 'company', targetId: id, schema: companyClassificationSchema, tier: 'fast', maxTokens: 900,
    user: `Allowed categories: ${catNames.join(', ')}\n\nWebsite text for ${c.name} (${finalUrl}):\n${text}`,
    fallback: () => classifyCompanyHeuristic(text, cats.map((x) => ({ name: x.name, keywords: x.keywords }))),
    refine: (o) => ({ ...o, categories: o.categories.filter((n) => catNames.includes(n)) }),
  });
  const out = ai.output;
  const updated: string[] = []; const sets: Record<string, unknown> = {};
  const prov = { ...(c.field_provenance as Record<string, unknown>) };
  const fill = (col: string, val: unknown, verified: boolean) => { if (val && (c[col] === null || c[col] === '' || (Array.isArray(c[col]) && !c[col].length))) { sets[col] = val; prov[col] = { verified, source: ai.source === 'ai' ? 'website (AI-read)' : 'website' }; updated.push(col); } };
  fill('description', metaDesc ? truncate(metaDesc, 600) : null, true);
  fill('linkedin_url', linkedin, true);
  fill('careers_url', careers ? new URL(careers, finalUrl).toString() : null, true);
  fill('product_description', out.product_description, false);
  fill('business_model', out.business_model, false);
  fill('target_customers', out.target_customers, false);
  fill('positioning', out.positioning, false);
  fill('gtm_model', out.gtm_model, false);
  fill('hq_city', out.hq_city, false);
  fill('founded_year', out.founded_year, false);
  if (c.stage === 'unknown' && out.stage_hint && out.stage_hint !== 'unknown') { sets.stage = out.stage_hint; prov.stage = { verified: false, source: 'website text (inferred)' }; updated.push('stage'); }
  sets.field_provenance = db.json(prov as never);
  sets.last_monitored_at = new Date();
  await db`update companies set ${db(sets as never)} where id = ${id}`;
  if (ats) await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${id}, ${ats.sourceKey}, ${ats.identifier}, ${finalUrl}, 'autodetected') on conflict do nothing`;
  let applied: string[] = [];
  const existingCats = await db`select 1 from company_category_links where company_id = ${id} limit 1`;
  if (out.categories.length && !existingCats.length) {
    const ids = cats.filter((x) => out.categories.includes(x.name));
    const rows = await db`select id, name from categories where name = any(${ids.map((x) => x.name)})`;
    for (const [i, r] of rows.entries()) await db`insert into company_category_links (company_id, category_id, is_primary, origin) values (${id}, ${r.id}, ${i === 0}, ${ai.source === 'ai' ? 'ai' : 'classifier'}) on conflict do nothing`;
    applied = rows.map((r) => r.name);
  }
  return { updated, skipped: null, categories: applied, source: ai.source };
}
