import { sql, type Sql } from '../db';
import { hasEnv } from '../env';
import { ALL_CONNECTORS, getConnector, targetSourceOf } from '../connectors';
import type { Connector } from '../connectors/types';
import { getSettings } from './settings';

export type SourceStatus = 'active' | 'connected' | 'not_connected' | 'unavailable' | 'failed' | 'restricted';

export const STATUS_LABEL: Record<SourceStatus, string> = {
  active: 'Active', connected: 'Connected', not_connected: 'Configured but not connected', unavailable: 'Unavailable', failed: 'Failed', restricted: 'Restricted',
};

export interface SourceView {
  key: string; name: string; group: string; kind: string; description: string; notes: string | null;
  status: SourceStatus; statusLabel: string; reason: string;
  enabled: boolean; intervalMinutes: number; config: Record<string, unknown>;
  requiredEnv: string[]; missingEnv: string[]; targets: number | null;
  lastRunAt: Date | null; lastSuccessAt: Date | null; lastError: string | null; consecutiveFailures: number; nextAllowedAt: Date | null;
  lastRun: { status: string; fetched: number; inserted: number; duplicates: number; errors: number; startedAt: Date } | null;
  restriction: { reason: string; alternative?: string } | null;
}

/** Creates a config row for every connector (idempotent). Restricted connectors are always disabled. */
export async function ensureSourceConfigs(db: Sql = sql()) {
  for (const c of ALL_CONNECTORS) {
    const enabled = c.kind !== 'restricted';
    await db`insert into source_configs (source_key, enabled, config, interval_minutes) values (${c.key}, ${enabled}, ${db.json((c.defaultConfig ?? {}) as never)}, ${c.defaultIntervalMinutes}) on conflict (source_key) do nothing`;
  }
}

export async function countTargets(c: Connector, db: Sql = sql()): Promise<number | null> {
  if (targetSourceOf(c) === 'company_sources') {
    const [r] = await db`select count(*)::int as n from company_sources cs join companies co on co.id = cs.company_id where cs.source_key = ${c.key} and cs.enabled and co.tracking_status in ('watchlist','tracking','priority')`;
    return r.n;
  }
  if (targetSourceOf(c) === 'tracked_companies') {
    const [r] = await db`select count(*)::int as n from companies where tracking_status in ('watchlist','tracking','priority')`;
    return r.n;
  }
  return null;
}

export function deriveStatus(c: Connector, row: { enabled: boolean; last_status: string | null; consecutive_failures: number; last_run_at: Date | null; last_error: string | null }, targets: number | null, partial = false): { status: SourceStatus; reason: string } {
  if (c.restriction) return { status: 'restricted', reason: c.restriction.reason };
  const missing = (c.requiredEnv ?? []).filter((n) => !process.env[n]);
  if (missing.length) return { status: 'not_connected', reason: `Missing credentials: ${missing.join(', ')}. Not collecting.` };
  if (c.needsTargets && (targets ?? 0) === 0) return { status: 'not_connected', reason: targetSourceOf(c) === 'tracked_companies' ? 'No tracked companies yet.' : 'No monitoring targets yet — add tracked companies with a careers/ATS or website URL.' };
  if (c.kind === 'manual') return { status: row.enabled ? 'active' : 'connected', reason: 'Works by manual capture; no automated collection.' };
  if (row.consecutive_failures >= 3) return { status: 'unavailable', reason: `${row.consecutive_failures} consecutive failures; retrying with backoff. Last error: ${row.last_error ?? 'unknown'}` };
  if (row.last_status === 'failed') return { status: 'failed', reason: row.last_error ?? 'Last run failed.' };
  if (!row.enabled) return { status: 'connected', reason: 'Ready but disabled.' };
  if (!row.last_run_at) return { status: 'connected', reason: 'Ready; has not run yet, so collection is not yet verified.' };
  return { status: 'active', reason: partial ? 'Collecting; some targets failed on the last run.' : 'Collecting normally.' };
}

export async function describeSources(db: Sql = sql()): Promise<SourceView[]> {
  await ensureSourceConfigs(db);
  const rows = await db`select * from source_configs`;
  const runs = await db`select distinct on (source_key) source_key, status, fetched, inserted, duplicates, errors, started_at from ingestion_runs order by source_key, started_at desc`;
  const out: SourceView[] = [];
  for (const c of ALL_CONNECTORS) {
    const row = rows.find((r) => r.source_key === c.key);
    if (!row) continue;
    const run = runs.find((r) => r.source_key === c.key);
    const targets = await countTargets(c, db);
    const { status, reason } = deriveStatus(c, row as never, targets, run?.status === 'partial');
    out.push({
      key: c.key, name: c.name, group: c.group, kind: c.kind, description: c.description, notes: c.notes ?? null, status, statusLabel: STATUS_LABEL[status], reason,
      enabled: row.enabled, intervalMinutes: row.interval_minutes ?? c.defaultIntervalMinutes, config: row.config, requiredEnv: c.requiredEnv ?? [], missingEnv: (c.requiredEnv ?? []).filter((n) => !process.env[n]),
      targets, lastRunAt: row.last_run_at, lastSuccessAt: row.last_success_at, lastError: row.last_error, consecutiveFailures: row.consecutive_failures, nextAllowedAt: row.next_allowed_at,
      lastRun: run ? { status: run.status, fetched: run.fetched, inserted: run.inserted, duplicates: run.duplicates, errors: run.errors, startedAt: run.started_at } : null,
      restriction: c.restriction ? { reason: c.restriction.reason, alternative: c.restriction.alternative } : null,
    });
  }
  return out;
}

export async function updateSourceConfig(key: string, patch: { enabled?: boolean; config?: Record<string, unknown>; intervalMinutes?: number }, db: Sql = sql()) {
  const c = getConnector(key);
  if (!c) throw new Error(`Unknown source: ${key}`);
  if (c.restriction && patch.enabled) throw new Error(`${c.name} is restricted and cannot be enabled: ${c.restriction.reason}`);
  if (patch.intervalMinutes !== undefined && patch.intervalMinutes < 15) throw new Error('Minimum interval is 15 minutes (rate-limit protection).');
  await ensureSourceConfigs(db);
  if (patch.enabled !== undefined) await db`update source_configs set enabled = ${patch.enabled}, updated_at = now() where source_key = ${key}`;
  if (patch.config) await db`update source_configs set config = ${db.json(patch.config as never)}, updated_at = now() where source_key = ${key}`;
  if (patch.intervalMinutes !== undefined) await db`update source_configs set interval_minutes = ${patch.intervalMinutes}, updated_at = now() where source_key = ${key}`;
  const [r] = await db`select * from source_configs where source_key = ${key}`;
  return r;
}

export async function recentRuns(limit = 30, db: Sql = sql()) {
  return db`select r.*, (select count(*)::int from ingestion_logs l where l.run_id = r.id and l.level in ('warn','error')) as problem_logs from ingestion_runs r order by started_at desc limit ${limit}`;
}
export async function runLogs(runId: string, db: Sql = sql()) {
  return db`select level, message, data, at from ingestion_logs where run_id = ${runId} order by id`;
}

export async function sourceHealthSummary(db: Sql = sql()) {
  const s = await describeSources(db);
  const count = (st: SourceStatus) => s.filter((x) => x.status === st).length;
  const settings = await getSettings();
  void settings;
  return { total: s.length, active: count('active'), connected: count('connected'), not_connected: count('not_connected'), failed: count('failed') + count('unavailable'), restricted: count('restricted') };
}

export { hasEnv };
