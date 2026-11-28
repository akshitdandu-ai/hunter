import { sql, type Sql } from '../db';
import { createLogger } from '../lib/logger';

const log = createLogger('maintenance');

export async function runMaintenance(db: Sql = sql()) {
  // A worker killed mid-run leaves its ingestion_runs row at 'running' forever; close those out honestly.
  const interrupted = (await db`update ingestion_runs set status = 'failed', finished_at = now(), error_message = 'interrupted (worker stopped before the run finished)' where status = 'running' and started_at < now() - interval '1 hour'`).count;
  const rawPruned = (await db`delete from raw_records where fetched_at < now() - interval '45 days'`).count;
  const logsPruned = (await db`delete from ingestion_logs where at < now() - interval '30 days'`).count;
  const runsPruned = (await db`delete from ingestion_runs where started_at < now() - interval '90 days'`).count;
  const queuePruned = (await db`delete from job_queue where status in ('done') and finished_at < now() - interval '7 days'`).count;
  // Jobs not seen for a week while still 'open' are likely gone from a board we stopped polling → mark stale (excluded from scoring/digest).
  const staleJobs = (await db`update jobs set status = 'stale' where status = 'open' and last_seen_at < now() - interval '10 days'`).count;
  await db`update opportunities set score = 0, band = 'low' where job_id in (select id from jobs where status = 'stale')`;
  const notNew = (await db`update activities set is_new = false where is_new and collected_at < now() - interval '3 days'`).count;
  log.info('maintenance done', { interrupted, rawPruned, logsPruned, runsPruned, queuePruned, staleJobs, notNew });
  return { interrupted, rawPruned, logsPruned, runsPruned, queuePruned, staleJobs, notNew };
}

const EXPORT_TABLES = ['app_settings', 'categories', 'company_lists', 'companies', 'company_category_links', 'company_list_members', 'company_funding', 'company_sources', 'contacts', 'source_configs', 'activities', 'activity_sightings',
  'jobs', 'job_sightings', 'signals', 'opportunities', 'opportunity_signals', 'opportunity_scores', 'pipeline_records', 'pipeline_events', 'outreach_messages', 'saved_items', 'notifications', 'digests', 'ai_analysis', 'ingestion_runs'] as const;

/** Everything the system holds about the user's search (raw fetched payloads and the job queue excluded). */
export async function exportAll(db: Sql = sql()) {
  const tables: Record<string, unknown[]> = {};
  for (const t of EXPORT_TABLES) tables[t] = await db.unsafe(`select * from "${t}"`);
  return { exportedAt: new Date().toISOString(), format: 'gtm-radar-export/1', tables };
}

export type PurgeScope = 'activities' | 'jobs' | 'signals' | 'outreach' | 'discovery_rejected' | 'everything';

/** Deletes collected data. `everything` keeps settings, taxonomy and source configuration. */
export async function purge(scope: PurgeScope, db: Sql = sql()) {
  const del = async (q: string) => (await db.unsafe(q)).count;
  switch (scope) {
    case 'activities': return { deleted: await del('delete from activities') + await del('delete from raw_records') };
    case 'jobs': return { deleted: await del('delete from jobs') };
    case 'signals': return { deleted: await del('delete from signals') };
    case 'outreach': return { deleted: await del('delete from outreach_messages') };
    case 'discovery_rejected': return { deleted: await del(`delete from companies where tracking_status = 'rejected'`) };
    case 'everything': {
      let n = 0;
      for (const t of ['pipeline_records', 'outreach_messages', 'opportunities', 'signals', 'activities', 'jobs', 'contacts', 'companies', 'raw_records', 'ai_analysis', 'notifications', 'digests', 'saved_items', 'ingestion_runs', 'job_queue']) n += await del(`delete from ${t}`);
      return { deleted: n };
    }
  }
}
