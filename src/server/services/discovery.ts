import { sql, type Sql } from '../db';
import { discoverySuggestionSchema } from '../ai/schemas';
import { createLogger } from '../lib/logger';
import { domainOf } from '../lib/text';
import { addFunding, createCompany, findExistingCompany } from './company';
import { runAi, BatchBudget } from './ai';
import { refreshCompany, computeCompanyScores } from './opportunity';
import { enqueue } from './queue';
import { getSettings } from './settings';

const log = createLogger('discovery');
void log;

export interface Lead {
  name: string; website?: string | null; description?: string | null; location?: string | null; stageHint?: string | null; sectors?: string[];
  reason: string; sourceUrl: string; via: string; origin?: 'discovered' | 'ai_suggested';
  funding?: { round: string; amount_text?: string | null; amount_usd?: number | null; investors?: string[]; lead_investor?: string | null; announced_on?: string | null } | null;
}

const STAGE_OK = new Set(['pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus', 'bootstrapped']);

export function recommendTracking(fit: number): 'priority' | 'tracking' | 'watchlist' | 'reject' {
  return fit >= 75 ? 'priority' : fit >= 58 ? 'tracking' : fit >= 42 ? 'watchlist' : 'reject';
}

/**
 * Adds a discovered company to the REVIEW QUEUE (pending_review). Never becomes tracked automatically unless the user configured
 * `targeting.autoWatchlistAbove` (and even then only to "watchlist"). Companies the user already rejected are never resurfaced.
 */
export async function addDiscoveredCompany(lead: Lead, db: Sql = sql()): Promise<{ id: string; created: boolean; status: string }> {
  const existing = await findExistingCompany(db, { name: lead.name, website: lead.website });
  if (existing) {
    // Add provenance for new sightings of a queued company; never change a decided company.
    const [c] = await db`select id, tracking_status, field_provenance from companies where id = ${existing.id}`;
    if (c.tracking_status === 'pending_review') {
      const prov = c.field_provenance as { discovery_sources?: { url: string; via: string }[] };
      const srcs = prov.discovery_sources ?? [];
      if (!srcs.some((s) => s.url === lead.sourceUrl)) {
        srcs.push({ url: lead.sourceUrl, via: lead.via });
        await db`update companies set field_provenance = ${db.json({ ...prov, discovery_sources: srcs } as never)} where id = ${c.id}`;
      }
    }
    return { id: existing.id, created: false, status: c.tracking_status };
  }
  const s = await getSettings();
  const stage = lead.funding ? ({ pre_seed: 'pre_seed', seed: 'seed', series_a: 'series_a', series_b: 'series_b', series_c: 'series_c_plus', series_d_plus: 'series_c_plus' } as Record<string, string>)[lead.funding.round] : undefined;
  const hint = lead.stageHint && STAGE_OK.has(lead.stageHint) ? lead.stageHint : undefined;
  const origin = lead.origin ?? 'discovered';
  const { id } = await createCompany({
    name: lead.name, website: lead.website, description: lead.description ?? null, hq_city: lead.location?.split(',')[0]?.trim() || null, stage: (stage ?? hint) as never,
    tracking_status: 'pending_review', data_origin: origin, discovered_via: lead.via, discovery_reason: lead.reason, hq_country: lead.location && !/india|bengaluru|bangalore|mumbai|delhi|gurgaon|gurugram|pune|hyderabad|chennai|noida/i.test(lead.location) ? lead.location : 'India',
  }, db);
  await db`update companies set field_provenance = field_provenance || ${db.json({ discovery_sources: [{ url: lead.sourceUrl, via: lead.via }], discovery: { verified: false, source: origin === 'ai_suggested' ? 'AI suggestion (unverified)' : lead.via } } as never)} where id = ${id}`;
  if (lead.funding) await addFunding(id, { round: lead.funding.round, amount_text: lead.funding.amount_text, amount_usd: lead.funding.amount_usd, investors: lead.funding.investors, lead_investor: lead.funding.lead_investor, announced_on: lead.funding.announced_on, source_url: lead.sourceUrl, verified: origin === 'discovered' }, db);
  const scores = await computeCompanyScores(id, db);
  const fit = Math.round((scores?.fit.ratio ?? 0) * 100);
  const rec = recommendTracking(fit);
  await db`update companies set recommended_tracking = ${rec} where id = ${id}`;
  let status = 'pending_review';
  if (s.targeting.autoWatchlistAbove > 0 && fit >= s.targeting.autoWatchlistAbove && origin === 'discovered') {
    status = 'watchlist';
    await db`update companies set tracking_status = 'watchlist' where id = ${id}`;
  }
  return { id, created: true, status };
}

export async function listReviewQueue(db: Sql = sql()) {
  const rows = await db`
    select c.*, 
      coalesce((select json_agg(json_build_object('round', f.round, 'amount_text', f.amount_text, 'amount_usd', f.amount_usd, 'announced_on', f.announced_on, 'investors', f.investors, 'lead_investor', f.lead_investor, 'source_url', f.source_url, 'verified', f.verified) order by f.announced_on desc nulls last) from company_funding f where f.company_id = c.id), '[]') as funding,
      coalesce((select json_agg(k.name) from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id), '[]') as industries,
      coalesce((select json_agg(json_build_object('url', a.url, 'title', a.title, 'source_key', a.source_key, 'published_at', a.published_at) order by a.published_at desc nulls last) from (select * from activities a where a.company_id = c.id and a.duplicate_of is null order by published_at desc nulls last limit 5) a), '[]') as sources
    from companies c where c.tracking_status = 'pending_review' order by c.fit_score desc nulls last, c.created_at desc limit 200`;
  return rows;
}

export type Decision = 'approve' | 'priority' | 'watchlist' | 'reject';

export async function decideCompany(id: string, decision: Decision, db: Sql = sql()) {
  const status = { approve: 'tracking', priority: 'priority', watchlist: 'watchlist', reject: 'rejected' }[decision];
  const r = await db`update companies set tracking_status = ${status} where id = ${id} and tracking_status = 'pending_review' returning id, website`;
  if (!r.length) return null;
  if (decision !== 'reject') {
    // Approved companies start being monitored. Website enrichment involves third-party fetches (retries, robots.txt), so it runs as a
    // queued job (worker or "Process queue now") instead of making the approve click wait. Scores are refreshed immediately from what we know.
    if (r[0].website) await enqueue('enrich', { companyId: id }, { dedupeKey: `enrich:${id}`, maxAttempts: 2 }, db);
    await refreshCompany(id, {}, db);
  }
  return { id, status };
}

/**
 * AI-assisted discovery. The model proposes companies from the targeting preferences; every suggestion is stored as an UNVERIFIED lead
 * (data_origin = ai_suggested) in the review queue. Requires an AI provider; with none configured it reports that and does nothing.
 */
export async function runAiDiscovery(opts: { batch?: BatchBudget } = {}, db: Sql = sql()): Promise<{ skipped?: string; added: number; existing: number }> {
  const s = await getSettings();
  const known = await db`select name from companies order by created_at desc limit 150`;
  let added = 0; let existingCount = 0;
  const res = await runAi({
    task: 'discover_ai', targetType: 'discovery', schema: discoverySuggestionSchema, tier: 'quality', maxTokens: 2000, batch: opts.batch, cache: false,
    user: `Target criteria:\n- Queries: ${s.targeting.discoveryQueries.join('; ')}\n- Geography: ${s.targeting.countries.join(', ')} (hubs: ${s.targeting.geographies.map((g) => g.name).join(', ')})\n- Stages: ${s.targeting.preferredStages.join(', ')}\n- Candidate background: ${s.profile.summary}\n\nAlready known (do not repeat): ${known.map((k) => k.name).join(', ')}\n\nSuggest up to 10 companies.`,
    fallback: () => ({ companies: [] }),
  });
  if (res.source !== 'ai') return { skipped: res.error ?? 'No AI provider configured — AI-assisted discovery is disabled. Discovery from funding news, YC and job sources still runs.', added: 0, existing: 0 };
  for (const c of res.output.companies) {
    const r = await addDiscoveredCompany({ name: c.name, website: c.website, description: c.one_line, location: c.location, stageHint: c.stage_hint, reason: `AI suggestion (unverified): ${c.why_relevant}`, sourceUrl: 'ai://discover', via: 'ai_discovery', origin: 'ai_suggested' }, db);
    if (r.created) added++; else existingCount++;
  }
  void domainOf;
  return { added, existing: existingCount };
}
