import { z } from 'zod';
import { sql, type Sql } from '../db';

export const ROLE_CATEGORIES = ['founder', 'ceo', 'coo', 'head_gtm', 'head_growth', 'head_marketing', 'chief_of_staff', 'commercial_lead', 'bu_lead', 'hiring_manager', 'recruiter', 'other'] as const;
export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

export function roleCategoryFromTitle(title?: string | null): RoleCategory {
  const t = (title ?? '').toLowerCase();
  if (/co-?founder|\bfounder\b/.test(t)) return 'founder';
  if (/\bceo\b|chief executive/.test(t)) return 'ceo';
  if (/\bcoo\b|chief operating/.test(t)) return 'coo';
  if (/chief of staff|founder'?s office/.test(t)) return 'chief_of_staff';
  if (/recruit|talent acquisition|people partner|hr (manager|lead|head)/.test(t)) return 'recruiter';
  if (/head of (gtm|go[- ]to[- ]market)|gtm (head|lead)|\bcro\b|chief revenue|vp.*(sales|revenue|gtm)|head of sales|chief commercial|chief business/.test(t)) return 'head_gtm';
  if (/head of growth|growth (head|lead)|vp.*growth|chief growth|\bcgo\b/.test(t)) return 'head_growth';
  if (/head of marketing|marketing (head|lead)|\bcmo\b|vp.*marketing|chief marketing/.test(t)) return 'head_marketing';
  if (/commercial|business (head|lead)|general manager|country (head|manager)|head of (business|partnerships)/.test(t)) return 'commercial_lead';
  if (/business unit|\bbu\b (head|lead)|vertical (head|lead)|category (head|lead)/.test(t)) return 'bu_lead';
  return 'other';
}

const LEADERSHIP = new Set<RoleCategory>(['founder', 'ceo', 'coo', 'head_gtm', 'head_growth', 'head_marketing', 'chief_of_staff', 'commercial_lead', 'bu_lead']);
export const isLeadershipRole = (r: RoleCategory) => LEADERSHIP.has(r);

export const contactInputSchema = z.object({
  company_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  title: z.string().max(200).nullable().optional(),
  role_category: z.enum(ROLE_CATEGORIES).optional(),
  profile_url: z.string().url().max(500).nullable().optional().or(z.literal('').transform(() => null)),
  source_url: z.string().url().max(1000).nullable().optional(),
  source_type: z.string().max(50).nullable().optional(),
  why_relevant: z.string().max(1000).nullable().optional(),
  provenance: z.enum(['manual', 'extracted', 'ai_inferred']).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  relationship_status: z.enum(['none', 'follows', 'connected', 'warm', 'close']).optional(),
  outreach_status: z.enum(['not_contacted', 'drafted', 'contacted', 'replied', 'in_conversation', 'closed']).optional(),
  last_contacted_at: z.string().nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});
export type ContactInput = z.infer<typeof contactInputSchema>;

const WHY: Record<string, string> = {
  founder: 'Founder — decides on commercial hires and scope.', ceo: 'CEO — decides on commercial hires and scope.', coo: 'COO — often owns operations and commercial build-out.',
  head_gtm: 'Leads GTM — likely hiring manager for commercial roles.', head_growth: 'Leads growth — likely hiring manager for growth roles.', head_marketing: 'Leads marketing — adjacent hiring manager.',
  chief_of_staff: "Chief of Staff — close to the founder's priorities.", commercial_lead: 'Commercial leader — likely hiring manager.', bu_lead: 'Business-unit leader.', hiring_manager: 'Hiring manager for the role.', recruiter: 'Recruiter handling the role.',
};

export async function upsertContact(raw: ContactInput, db: Sql = sql()) {
  const c = contactInputSchema.parse(raw);
  const cat = c.role_category ?? roleCategoryFromTitle(c.title);
  const why = c.why_relevant ?? WHY[cat] ?? null;
  const [r] = await db`insert into contacts (company_id, name, title, role_category, is_leadership, profile_url, source_url, source_type, why_relevant, provenance, confidence, relationship_status, outreach_status, last_contacted_at, notes)
    values (${c.company_id ?? null}, ${c.name}, ${c.title ?? null}, ${cat}, ${isLeadershipRole(cat)}, ${c.profile_url ?? null}, ${c.source_url ?? null}, ${c.source_type ?? null}, ${why}, ${c.provenance ?? 'manual'}, ${c.confidence ?? null},
      ${c.relationship_status ?? 'none'}, ${c.outreach_status ?? 'not_contacted'}, ${c.last_contacted_at ?? null}, ${c.notes ?? null})
    on conflict (company_id, lower(name)) do update set
      title = coalesce(excluded.title, contacts.title), role_category = case when excluded.role_category <> 'other' then excluded.role_category else contacts.role_category end,
      is_leadership = contacts.is_leadership or excluded.is_leadership, profile_url = coalesce(excluded.profile_url, contacts.profile_url),
      source_url = coalesce(contacts.source_url, excluded.source_url), why_relevant = coalesce(contacts.why_relevant, excluded.why_relevant),
      provenance = case when contacts.provenance = 'manual' then 'manual' else excluded.provenance end
    returning *`;
  return r;
}

export async function updateContact(id: string, patch: Partial<ContactInput>, db: Sql = sql()) {
  const p = contactInputSchema.partial().parse(patch);
  const sets: Record<string, unknown> = {};
  for (const k of ['name', 'title', 'profile_url', 'source_url', 'why_relevant', 'relationship_status', 'outreach_status', 'last_contacted_at', 'notes', 'role_category'] as const) if (k in p) sets[k] = p[k];
  if ('title' in p && !('role_category' in p)) sets.role_category = roleCategoryFromTitle(p.title);
  if (sets.role_category) sets.is_leadership = isLeadershipRole(sets.role_category as RoleCategory);
  if (!Object.keys(sets).length) return (await db`select * from contacts where id = ${id}`)[0] ?? null;
  const [r] = await db`update contacts set ${db(sets as never)} where id = ${id} returning *`;
  return r ?? null;
}

export const deleteContact = async (id: string, db: Sql = sql()) => (await db`delete from contacts where id = ${id}`).count > 0;

export interface ContactFilters { q?: string; companyId?: string; role?: string; outreach?: string; leadership?: boolean; limit?: number; offset?: number }
export async function listContacts(f: ContactFilters = {}, db: Sql = sql()) {
  const w = [db`true`];
  if (f.q) w.push(db`(c.search @@ plainto_tsquery('simple', ${f.q}) or c.name ilike ${'%' + f.q + '%'})`);
  if (f.companyId) w.push(db`c.company_id = ${f.companyId}`);
  if (f.role) w.push(db`c.role_category = ${f.role}`);
  if (f.outreach) w.push(db`c.outreach_status = ${f.outreach}`);
  if (f.leadership !== undefined) w.push(db`c.is_leadership = ${f.leadership}`);
  const where = w.reduce((a, b) => db`${a} and ${b}`);
  const rows = await db`select c.*, co.name as company_name, co.stage as company_stage from contacts c left join companies co on co.id = c.company_id where ${where}
    order by c.is_leadership desc, (c.outreach_status = 'not_contacted') desc, c.created_at desc limit ${Math.min(f.limit ?? 100, 300)} offset ${f.offset ?? 0}`;
  const [{ n }] = await db`select count(*)::int as n from contacts c where ${where}`;
  return { rows, total: n as number };
}

/** People who are named, with a title, in sources we already hold (news, posts). Never guesses names or contact details. */
export async function extractContactsFromActivity(companyId: string, activityId: string, url: string, people: { name: string; title: string | null }[], db: Sql = sql()) {
  let n = 0;
  for (const p of people) {
    if (!p.name || p.name.split(/\s+/).length < 2 || !p.title) continue;
    const cat = roleCategoryFromTitle(p.title);
    if (cat === 'other') continue;
    await upsertContact({ company_id: companyId, name: p.name, title: p.title, role_category: cat, source_url: url, source_type: 'activity', provenance: 'extracted', confidence: 0.6, why_relevant: `${WHY[cat] ?? ''} Named as ${p.title} in a source we collected.`.trim() }, db);
    n++;
  }
  void activityId;
  return n;
}

/** Heuristic person+title extraction for appointment announcements ("X appoints Jane Rao as Chief Revenue Officer"). */
export function extractPeopleHeuristic(text: string): { name: string; title: string }[] {
  const out: { name: string; title: string }[] = [];
  const re = /(?:appoints?|names?|hires?|welcomes?|ropes in|taps|elevates?|promotes?)\s+([A-Z][a-z]+(?:\s[A-Z][a-z.]+){1,2})\s+as\s+((?:its\s+|the\s+|new\s+)?(?:Chief|Head|VP|Vice President|Director|General Manager|Co-?founder)[A-Za-z&' -]{3,50}?)(?=[.,;:]|\s+(?:to|at|for|who|with|and)\b|$)/g;
  for (const m of text.matchAll(re)) out.push({ name: m[1].trim(), title: m[2].replace(/^(its|the|new)\s+/i, '').trim() });
  return out;
}
