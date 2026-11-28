import { sql, type Sql } from '../db';
import { normalizeCompanyName } from '../lib/text';

export const SEARCH_TYPES = ['companies', 'jobs', 'people', 'posts', 'articles', 'signals', 'opportunities'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export interface SearchHit { type: SearchType; id: string; title: string; subtitle: string | null; snippet: string | null; href: string; date: string | null; score: number | null; companyId?: string | null }

/** Global search: Postgres full-text (websearch syntax: "quoted phrases", -exclude, OR) plus prefix/trigram matching on names. */
export async function globalSearch(q: string, opts: { types?: SearchType[]; limit?: number; companyId?: string } = {}, db: Sql = sql()): Promise<{ hits: SearchHit[]; counts: Record<string, number> }> {
  const query = q.trim();
  if (query.length < 2) return { hits: [], counts: {} };
  const types = opts.types?.length ? opts.types : [...SEARCH_TYPES];
  const limit = Math.min(opts.limit ?? 8, 50);
  const like = `%${query.replace(/[%_]/g, '\\$&')}%`;
  const norm = `%${normalizeCompanyName(query)}%`;
  const co = opts.companyId;
  const hits: SearchHit[] = [];
  const counts: Record<string, number> = {};
  const add = (type: SearchType, rows: Record<string, any>[], map: (r: Record<string, any>) => Omit<SearchHit, 'type'>) => { counts[type] = rows.length; for (const r of rows) hits.push({ type, ...map(r) }); };
  const has = (t: SearchType) => types.includes(t);

  if (has('companies')) add('companies', await db`select id, name, stage, hq_city, tracking_status, fit_score, left(coalesce(description, ''), 160) as snip, ts_rank(search, websearch_to_tsquery('english', ${query})) as rank
      from companies where (search @@ websearch_to_tsquery('english', ${query}) or normalized_name like ${norm} or name ilike ${like}) ${co ? db`and id = ${co}` : db``} order by (normalized_name like ${norm}) desc, rank desc, fit_score desc nulls last limit ${limit}`,
    (r) => ({ id: r.id, title: r.name, subtitle: [r.stage?.replace(/_/g, ' '), r.hq_city, r.tracking_status === 'pending_review' ? 'in review queue' : null].filter(Boolean).join(' · '), snippet: r.snip || null, href: `/companies/${r.id}`, date: null, score: r.fit_score }));

  if (has('jobs')) add('jobs', await db`select j.id, j.title, j.score, j.location_raw, j.posted_at, c.name as company, c.id as company_id, left(coalesce(j.ai_summary, j.description, ''), 160) as snip
      from jobs j join companies c on c.id = j.company_id where j.duplicate_of is null and (j.search @@ websearch_to_tsquery('english', ${query}) or j.title ilike ${like}) ${co ? db`and j.company_id = ${co}` : db``} order by j.score desc nulls last limit ${limit}`,
    (r) => ({ id: r.id, title: r.title, subtitle: `${r.company}${r.location_raw ? ` · ${r.location_raw}` : ''}`, snippet: r.snip || null, href: `/jobs?open=${r.id}`, date: r.posted_at, score: r.score, companyId: r.company_id }));

  if (has('people')) add('people', await db`select p.id, p.name, p.title, p.company_id, c.name as company from contacts p left join companies c on c.id = p.company_id
      where (p.search @@ plainto_tsquery('simple', ${query}) or p.name ilike ${like} or p.title ilike ${like}) ${co ? db`and p.company_id = ${co}` : db``} order by p.is_leadership desc limit ${limit}`,
    (r) => ({ id: r.id, title: r.name, subtitle: [r.title, r.company].filter(Boolean).join(' · '), snippet: null, href: `/people?open=${r.id}`, date: null, score: null, companyId: r.company_id }));

  for (const [t, srcTypes] of [['posts', ['linkedin_post', 'founder_post', 'news', 'blog', 'press_release', 'funding', 'website', 'manual', 'other']], ['articles', ['linkedin_article']]] as const) {
    if (has(t)) add(t, await db`select a.id, a.title, a.url, a.source_type, a.published_at, a.relevance_score, a.company_id, c.name as company, left(coalesce(a.ai_summary, a.content, ''), 160) as snip
        from activities a left join companies c on c.id = a.company_id where a.duplicate_of is null and a.source_type = any(${srcTypes as unknown as string[]}) and a.search @@ websearch_to_tsquery('english', ${query}) ${co ? db`and a.company_id = ${co}` : db``} order by a.published_at desc nulls last limit ${limit}`,
      (r) => ({ id: r.id, title: r.title ?? r.url, subtitle: [r.company, r.source_type.replace(/_/g, ' ')].filter(Boolean).join(' · '), snippet: r.snip || null, href: `/activity?open=${r.id}`, date: r.published_at, score: r.relevance_score, companyId: r.company_id }));
  }

  if (has('signals')) add('signals', await db`select s.id, s.signal_type, s.summary, s.occurred_at, s.strength, s.company_id, c.name as company from signals s join companies c on c.id = s.company_id
      where not s.dismissed and (s.summary ilike ${like} or s.evidence_quote ilike ${like} or s.signal_type ilike ${like}) ${co ? db`and s.company_id = ${co}` : db``} order by s.occurred_at desc limit ${limit}`,
    (r) => ({ id: r.id, title: r.summary, subtitle: `${r.company} · ${r.signal_type.replace(/_/g, ' ')}`, snippet: null, href: `/companies/${r.company_id}`, date: r.occurred_at, score: r.strength, companyId: r.company_id }));

  if (has('opportunities')) add('opportunities', await db`select o.id, o.title, o.kind, o.score, o.last_signal_at, o.company_id, c.name as company, left(coalesce(o.why_interesting, ''), 160) as snip
      from opportunities o join companies c on c.id = o.company_id where (o.search @@ websearch_to_tsquery('english', ${query}) or o.title ilike ${like} or c.name ilike ${like}) ${co ? db`and o.company_id = ${co}` : db``} order by o.score desc limit ${limit}`,
    (r) => ({ id: r.id, title: `${r.company} — ${r.title}`, subtitle: r.kind === 'proactive' ? 'Proactive opportunity' : 'Open role', snippet: r.snip || null, href: `/radar?open=${r.id}`, date: r.last_signal_at, score: r.score, companyId: r.company_id }));

  return { hits, counts };
}
