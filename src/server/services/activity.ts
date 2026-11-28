import { sql, type Sql } from '../db';
import type { NormalizedItem } from '../connectors/types';
import { analyzeActivityHeuristic, groundSignals, extractSubjectCompany, looksLikeInvestor } from '../ai/heuristics';
import { activityAnalysisSchema, type ActivityAnalysis } from '../ai/schemas';
import { findActivityDuplicate, type ActivityCandidate } from '../ingestion/dedupe';
import { CompanyIndex } from '../ingestion/entity-match';
import { canonicalUrl, shortHash, titleFingerprint, truncate } from '../lib/text';
import { createLogger } from '../lib/logger';
import { addFunding } from './company';
import { extractContactsFromActivity, extractPeopleHeuristic, upsertContact } from './people';
import { addDiscoveredCompany } from './discovery';
import { BatchBudget, runAi } from './ai';
import { getSettings } from './settings';
import { recordSignal } from './signal';
import { SIGNAL_BY_TYPE } from '../domain';

const log = createLogger('activity');
type ActItem = Extract<NormalizedItem, { kind: 'activity' }>;

export interface UpsertActivityResult { id: string; inserted: boolean; duplicateOf: string | null }

export async function upsertActivity(item: ActItem, companyId: string | null, sourceKey: string, rawRecordId: string | null, db: Sql = sql()): Promise<UpsertActivityResult> {
  const canonical = canonicalUrl(item.url);
  const dedupeKey = item.title ? titleFingerprint(item.title) : shortHash(item.content ?? item.url);
  const now = new Date();
  const published = item.publishedAt && item.publishedAt <= now ? item.publishedAt : item.publishedAt ? now : null;

  const [existing] = await db`select id, duplicate_of from activities where source_key = ${sourceKey} and external_id = ${item.externalId}`;
  if (existing) {
    await db`update activities set content = coalesce(${item.content}, content), title = coalesce(${item.title}, title) where id = ${existing.id}`;
    return { id: existing.id, inserted: false, duplicateOf: existing.duplicate_of };
  }

  const ts = +(published ?? now);
  const cands = await db`select id, title, canonical_url, dedupe_key, company_id, extract(epoch from coalesce(published_at, collected_at)) * 1000 as ts from activities
    where duplicate_of is null and (canonical_url = ${canonical} or dedupe_key = ${dedupeKey} or coalesce(published_at, collected_at) >= ${new Date(ts - 22 * 86_400_000)}) limit 600`;
  const dup = findActivityDuplicate({ title: item.title, canonical, dedupeKey, companyId, ts }, cands.map((c) => ({ ...c, ts: Number(c.ts) })) as ActivityCandidate[]);

  const [row] = await db`insert into activities (company_id, source_key, source_type, external_id, url, title, content, author, published_at, raw_record_id, canonical_url, dedupe_key, content_hash, duplicate_of, analysis_status)
    values (${companyId}, ${sourceKey}, ${item.sourceType}, ${item.externalId}, ${item.url}, ${item.title}, ${item.content ? truncate(item.content, 20000) : null}, ${item.author ?? null}, ${published}, ${rawRecordId}, ${canonical}, ${dedupeKey},
      ${shortHash(`${item.title ?? ''}${item.content ?? ''}`, 24)}, ${dup?.id ?? null}, ${dup ? 'skipped' : 'pending'}) returning id`;
  // Every place an announcement was seen is preserved against the primary record.
  await db`insert into activity_sightings (activity_id, source_key, url, title) values (${dup?.id ?? row.id}, ${sourceKey}, ${item.url}, ${item.title}) on conflict do nothing`;
  return { id: row.id, inserted: true, duplicateOf: dup?.id ?? null };
}

export interface AnalyzeResult { signals: number; companyId: string | null; discoveredCompanyId: string | null; source: 'ai' | 'heuristic' }

/** AI (or rule-based) analysis of one activity → category, summary, entities, signals, funding; may queue a newly-seen company for review. */
export async function analyzeActivity(id: string, opts: { batch?: BatchBudget; index?: CompanyIndex } = {}, db: Sql = sql()): Promise<AnalyzeResult | null> {
  const [a] = await db`select * from activities where id = ${id}`;
  if (!a) return null;
  if (a.duplicate_of) { await db`update activities set analysis_status = 'skipped' where id = ${id}`; return null; }
  const settings = await getSettings();
  const text = `${a.title ?? ''}\n${a.content ?? ''}`.trim();
  let companyId: string | null = a.company_id;

  // Is the author a known leader at this company? (strengthens founder-hiring signals)
  let authorIsLeader = false;
  if (a.author && companyId) {
    const [l] = await db`select 1 from contacts where company_id = ${companyId} and lower(name) = lower(${a.author}) and is_leadership limit 1`;
    authorIsLeader = !!l;
  }
  if (a.source_type === 'founder_post') authorIsLeader = true;

  // Company matching for company-less items (news): look for tracked company names in the headline.
  if (!companyId) {
    const idx = opts.index ?? (await CompanyIndex.load(db));
    const hits = idx.findInText(`${a.title ?? ''}`);
    if (hits.length === 1) companyId = hits[0].id;
  }

  const heur = analyzeActivityHeuristic({ title: a.title, content: a.content, sourceType: a.source_type, authorIsLeader });
  const ai = await runAi({
    task: 'analyze_activity', targetType: 'activity', targetId: id, schema: activityAnalysisSchema, tier: 'fast', maxTokens: 1400, batch: opts.batch,
    user: `Source type: ${a.source_type}\nAuthor: ${a.author ?? 'unknown'}${authorIsLeader ? ' (a founder/leader at the company)' : ''}\nPublished: ${a.published_at ? new Date(a.published_at).toISOString().slice(0, 10) : 'unknown'}\nURL: ${a.url}\n\nTitle: ${a.title ?? ''}\n\nText:\n${truncate(a.content ?? '', 4000)}`,
    fallback: () => heur,
    refine: (o) => ({ ...o, signals: groundSignals(o.signals, text) }),
  }).catch(() => ({ output: heur as ActivityAnalysis, source: 'heuristic' as const, analysisId: null }));
  const out: ActivityAnalysis = ai.output;
  const source: 'ai' | 'heuristic' = ai.source;

  const useSettingsAi = settings.ai.useAiForActivities;
  void useSettingsAi;

  // Resolve a company from the model's/heuristic's subject when we still have none.
  let discovered: string | null = null;
  if (!companyId && out.subject_company) {
    const idx = opts.index ?? (await CompanyIndex.load(db));
    const known = idx.match({ name: out.subject_company });
    if (known) companyId = known.id;
    else {
      // Unknown companies only enter the review queue on a funding story or explicit hiring evidence — appointments, product news and
      // revenue stories about companies we do not track are noise — and investors/funds launching funds are never startups.
      const hiring = out.signals.some((s) => SIGNAL_BY_TYPE[s.type]?.group === 'hiring' || s.type === 'founder_hiring_intent');
      const indiaish = /india|bengaluru|bangalore|mumbai|delhi|gurgaon|gurugram|pune|hyderabad|chennai|noida/i.test(`${out.location ?? ''} ${text}`);
      if ((out.funding || hiring) && indiaish && !looksLikeInvestor(out.subject_company) && ['news', 'funding', 'press_release'].includes(a.source_type) && extractSubjectCompany(`${out.subject_company} raises`) === out.subject_company) {
        const r = await addDiscoveredCompany({
          name: out.subject_company, location: out.location, description: null,
          reason: `${out.summary}`, sourceUrl: a.url, via: a.source_key,
          funding: out.funding ? { round: out.funding.round, amount_text: out.funding.amount_text, amount_usd: out.funding.amount_usd, investors: out.funding.investors, lead_investor: out.funding.lead_investor, announced_on: a.published_at ? new Date(a.published_at).toISOString().slice(0, 10) : null } : null,
        }, db);
        companyId = r.id; discovered = r.id;
        opts.index?.add({ id: r.id, name: out.subject_company, normalized: out.subject_company.toLowerCase(), domain: null, tracking_status: r.status });
      }
    }
  }

  const top = [...out.signals].sort((x, y) => y.strength * y.confidence - x.strength * x.confidence)[0];
  const [co] = companyId ? await db`select tracking_status from companies where id = ${companyId}` : [];
  const tracked = co && ['watchlist', 'tracking', 'priority'].includes(co.tracking_status);
  const relevance = top ? Math.round(top.strength * top.confidence * (tracked ? 1 : 0.7)) : companyId ? (tracked ? 12 : 8) : 0;
  const occurred = a.published_at ? new Date(a.published_at) : new Date(a.collected_at);

  await db`update activities set company_id = ${companyId}, category = ${out.category}, ai_summary = ${out.summary}, entities = ${db.json({ people: out.people, funding: out.funding, location: out.location, subject_company: out.subject_company, analysis_source: source } as never)},
    signal_type = ${top?.type ?? null}, signal_strength = ${top ? Math.round(top.strength) : null}, confidence = ${top?.confidence ?? null}, relevance_score = ${relevance}, analysis_status = 'done', analyzed_at = now() where id = ${id}`;

  // The same funding round is reported by many outlets in different words; keep ONE feed item per company+round window and all links.
  if (companyId && out.category === 'funding' && out.funding && !out.funding.planned) {
    const [primary] = await db`select id from activities where company_id = ${companyId} and id <> ${id} and duplicate_of is null and category = 'funding' and analysis_status = 'done'
      and abs(extract(epoch from (coalesce(published_at, collected_at) - ${occurred}))) < ${10 * 86400} order by collected_at asc limit 1`;
    if (primary) {
      await db`update activities set duplicate_of = ${primary.id} where id = ${id}`;
      await db`insert into activity_sightings (activity_id, source_key, url, title) values (${primary.id}, ${a.source_key}, ${a.url}, ${a.title}) on conflict do nothing`;
    }
  }
  let count = 0;
  if (companyId) {
    for (const s of out.signals) {
      const r = await recordSignal(companyId, { type: s.type, strength: s.strength, confidence: s.confidence, summary: s.summary, evidenceQuote: s.evidence_quote, activityId: id, sourceUrl: a.url, occurredAt: occurred, origin: source === 'ai' ? 'ai' : 'heuristic' }, db);
      if (r) count++;
    }
    if (out.funding && out.funding.round !== 'unknown' && !out.funding.planned) {
      await addFunding(companyId, { round: out.funding.round, amount_text: out.funding.amount_text, amount_usd: out.funding.amount_usd, investors: out.funding.investors, lead_investor: out.funding.lead_investor, announced_on: occurred.toISOString().slice(0, 10), source_url: a.url, activity_id: id, verified: ['news', 'funding', 'press_release', 'blog', 'manual', 'linkedin_post', 'founder_post'].includes(a.source_type), confidence: top?.confidence ?? 0.6 }, db);
    }
    await db`update companies set last_activity_at = greatest(coalesce(last_activity_at, ${occurred}), ${occurred}) where id = ${companyId}`;
    // People named with a title in the source (appointments etc.); never invented.
    const people = out.people.length ? out.people : extractPeopleHeuristic(text);
    if (people.length) await extractContactsFromActivity(companyId, id, a.url, people, db);
    // A post authored by someone the user flagged as a founder/leader is itself evidence they are relevant.
    if (a.author && a.source_type === 'founder_post') await upsertContact({ company_id: companyId, name: a.author, role_category: 'founder', source_url: a.url, source_type: 'linkedin_post', provenance: 'manual', why_relevant: 'Marked as a founder/leader by you when capturing their post.' }, db);
  }
  log.debug('analyzed activity', { id, source, signals: count });
  return { signals: count, companyId, discoveredCompanyId: discovered, source };
}

// ───────────────────────── reads / flags ─────────────────────────

export interface ActivityFilters {
  q?: string; companyId?: string; category?: string; signalType?: string; sourceType?: string; source?: string; from?: string; to?: string; minRelevance?: number;
  reviewed?: boolean; saved?: boolean; industry?: string; sort?: 'date' | 'relevance'; limit?: number; offset?: number; includeNoise?: boolean;
}

export async function listActivities(f: ActivityFilters = {}, db: Sql = sql()) {
  const limit = Math.min(f.limit ?? 50, 200);
  const w = [db`a.duplicate_of is null`];
  if (f.q) w.push(db`a.search @@ websearch_to_tsquery('english', ${f.q})`);
  if (f.companyId) w.push(db`a.company_id = ${f.companyId}`);
  if (f.category) w.push(db`a.category = ${f.category}`);
  if (f.signalType) w.push(db`a.signal_type = ${f.signalType}`);
  if (f.sourceType) w.push(db`a.source_type = ${f.sourceType}`);
  if (f.source) w.push(db`a.source_key = ${f.source}`);
  if (f.from) w.push(db`coalesce(a.published_at, a.collected_at) >= ${f.from}`);
  if (f.to) w.push(db`coalesce(a.published_at, a.collected_at) <= ${f.to}`);
  if (f.minRelevance !== undefined) w.push(db`coalesce(a.relevance_score, 0) >= ${f.minRelevance}`);
  if (f.reviewed !== undefined) w.push(db`a.reviewed = ${f.reviewed}`);
  if (f.saved === true) w.push(db`exists (select 1 from saved_items s where s.item_type = 'activity' and s.item_id = a.id)`);
  if (f.saved === false) w.push(db`not exists (select 1 from saved_items s where s.item_type = 'activity' and s.item_id = a.id)`);
  // By default hide items that are not about any known company and carry no signal (generic news noise).
  if (!f.includeNoise && !f.q) w.push(db`(a.company_id is not null or coalesce(a.relevance_score, 0) > 0 or a.analysis_status = 'pending')`);
  if (f.industry) w.push(db`exists (select 1 from company_category_links l join categories k on k.id = l.category_id where l.company_id = a.company_id and (k.id::text = ${f.industry} or k.slug = ${f.industry}))`);
  const where = w.reduce((x, y) => db`${x} and ${y}`);
  const order = f.sort === 'relevance' ? db`coalesce(a.relevance_score, 0) desc, coalesce(a.published_at, a.collected_at) desc` : db`coalesce(a.published_at, a.collected_at) desc`;
  const rows = await db`
    select a.id, a.company_id, c.name as company_name, a.source_key, a.source_type, a.url, a.title, left(a.content, 600) as content, a.author, a.published_at, a.collected_at, a.category, a.ai_summary,
      a.entities, a.signal_type, a.signal_strength, a.confidence, a.relevance_score, a.is_new, a.reviewed, a.analysis_status,
      exists (select 1 from saved_items s where s.item_type = 'activity' and s.item_id = a.id) as saved,
      (select count(*)::int from activity_sightings s where s.activity_id = a.id) as sighting_count,
      (select json_agg(json_build_object('source_key', s.source_key, 'url', s.url, 'title', s.title)) from activity_sightings s where s.activity_id = a.id) as sightings
    from activities a left join companies c on c.id = a.company_id where ${where} order by ${order} limit ${limit} offset ${f.offset ?? 0}`;
  const [{ n }] = await db`select count(*)::int as n from activities a where ${where}`;
  return { rows, total: n as number };
}

export async function setActivityFlags(id: string, flags: { reviewed?: boolean; saved?: boolean }, db: Sql = sql()) {
  if (flags.reviewed !== undefined) await db`update activities set reviewed = ${flags.reviewed}, is_new = ${flags.reviewed ? false : true} where id = ${id}`;
  if (flags.saved === true) await db`insert into saved_items (item_type, item_id) values ('activity', ${id}) on conflict do nothing`;
  if (flags.saved === false) await db`delete from saved_items where item_type = 'activity' and item_id = ${id}`;
}

export async function getActivity(id: string, db: Sql = sql()) {
  const [a] = await db`select a.*, c.name as company_name from activities a left join companies c on c.id = a.company_id where a.id = ${id}`;
  if (!a) return null;
  const sightings = await db`select source_key, url, title, seen_at from activity_sightings where activity_id = ${id} order by seen_at`;
  const signals = await db`select * from signals where activity_id = ${id}`;
  return { ...a, sightings, signals };
}
