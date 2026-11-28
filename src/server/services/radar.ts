import { sql, type Sql } from '../db';
import { aiStatus } from './ai';
import { describeSources } from './source-registry';
import { schedulerStatus } from './scheduler';
import { listOpportunities } from './opportunity';
import { getSettings } from './settings';
import { pickEmailProvider } from '../email/providers';
import { pipelineOverview } from './crm';

/** Everything the Radar dashboard shows, in one round trip. Actionable lists first; counts are context. */
export async function radarData(db: Sql = sql()) {
  const settings = await getSettings();
  const min = settings.notifications.minScore;
  const [counts] = await db`select
      (select count(*)::int from companies where tracking_status in ('watchlist','tracking','priority')) as tracked,
      (select count(*)::int from companies where tracking_status = 'pending_review') as review_queue,
      (select count(*)::int from companies where is_demo) as demo_companies,
      (select count(*)::int from jobs where first_seen_at >= now() - interval '24 hours' and duplicate_of is null and not excluded) as jobs_24h,
      (select count(*)::int from activities where collected_at >= now() - interval '24 hours' and duplicate_of is null) as activities_24h,
      (select count(*)::int from signals where detected_at >= now() - interval '24 hours' and not dismissed) as signals_24h,
      (select count(*)::int from jobs where status = 'open' and duplicate_of is null and not excluded) as open_jobs`;
  const [highPriority, proactive, newJobs] = await Promise.all([
    listOpportunities({ minScore: Math.max(70, min), limit: 8 }, db),
    listOpportunities({ kind: 'proactive', minScore: settings.scoring.proactiveMinScore, limit: 8 }, db),
    db`select o.id, o.score, o.band, o.why_interesting, o.suggested_action, o.status, j.id as job_id, j.title, j.url, j.location_raw, j.posted_at, j.first_seen_at, j.source_key, c.id as company_id, c.name as company_name, c.stage as company_stage, c.hq_city,
        coalesce((select json_agg(k.name) from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id), '[]') as industries
       from opportunities o join jobs j on j.id = o.job_id join companies c on c.id = o.company_id
       where c.tracking_status in ('watchlist','tracking','priority') and j.status = 'open' and j.duplicate_of is null and not j.excluded and o.status <> 'dismissed' and j.first_seen_at >= now() - interval '10 days'
       order by o.score desc limit 8`,
  ]);
  const [hiringSignals, recentlyFunded, growth, attention, followUps] = await Promise.all([
    db`select distinct on (s.company_id) s.id, s.signal_type, s.signal_group, s.polarity, s.summary, s.evidence_quote, s.origin, s.occurred_at, s.source_url, s.evidence_level, s.confidence, c.id as company_id, c.name as company_name, c.stage, c.fit_score
       from signals s join companies c on c.id = s.company_id where not s.dismissed and s.polarity = 'positive' and s.signal_group in ('hiring','founder') and s.origin <> 'job' and s.occurred_at >= now() - interval '21 days'
         and c.tracking_status in ('watchlist','tracking','priority') order by s.company_id, s.strength * s.confidence desc`,
    db`select c.id, c.name, c.stage, c.hq_city, c.fit_score, f.round, f.amount_text, f.announced_on, f.investors, f.source_url, f.verified
       from company_funding f join companies c on c.id = f.company_id where c.tracking_status in ('watchlist','tracking','priority') and f.announced_on >= current_date - 120 order by f.announced_on desc limit 8`,
    db`select distinct on (s.company_id) s.id, s.signal_type, s.signal_group, s.polarity, s.summary, s.evidence_quote, s.origin, s.confidence, s.occurred_at, s.source_url, c.id as company_id, c.name as company_name, c.stage, c.fit_score
       from signals s join companies c on c.id = s.company_id where not s.dismissed and s.polarity = 'positive' and s.signal_group in ('growth','leadership') and s.occurred_at >= now() - interval '30 days'
         and c.tracking_status in ('watchlist','tracking','priority') order by s.company_id, s.strength * s.confidence desc`,
    db`select distinct on (c.id) c.id as company_id, c.name as company_name, c.stability_score, s.signal_type, s.summary, s.confidence, s.occurred_at, s.source_url
       from signals s join companies c on c.id = s.company_id where not s.dismissed and s.polarity = 'negative' and s.occurred_at >= now() - interval '90 days' and c.tracking_status in ('watchlist','tracking','priority')
       order by c.id, s.occurred_at desc`,
    pipelineOverview(db),
  ]);
  const sources = await describeSources(db);
  const sched = await schedulerStatus(db);
  const ai = aiStatus();
  const email = pickEmailProvider(settings.notifications.provider);
  return {
    counts, highPriority, proactive, newJobs,
    hiringSignals: hiringSignals.slice(0, 8), recentlyFunded, growth: growth.slice(0, 8), attention: attention.slice(0, 8), followUps: followUps.followUps, interviews: followUps.interviews,
    minScore: min,
    system: {
      worker: sched.worker, ai: { provider: ai.provider, configured: ai.configured }, email: { provider: email?.name ?? null, to: settings.notifications.emailTo || null },
      sources: { total: sources.length, active: sources.filter((s) => s.status === 'active').length, problems: sources.filter((s) => ['failed', 'unavailable'].includes(s.status)).length, notConnected: sources.filter((s) => s.status === 'not_connected').length, restricted: sources.filter((s) => s.status === 'restricted').length },
    },
  };
}
