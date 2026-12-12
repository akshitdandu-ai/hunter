import { sql, type Sql } from '../db';
import { createLogger } from '../lib/logger';
import { ACTIVITY_CONNECTORS, DISCOVERY_CONNECTORS, JOB_CONNECTORS, NEWS_CONNECTORS, getConnector } from '../connectors';
import { analyzePending, runIngestion } from '../ingestion/pipeline';
import { runAiDiscovery } from './discovery';
import { generateAndSendDigest, notifyNewOpportunities } from './notification';
import { refreshAll, refreshCompany } from './opportunity';
import { claimNext, complete, enqueue, fail, recoverStale, queueStats, type QueueJob } from './queue';
import { getSettings, getSettingRow, putSettingRow } from './settings';
import { runMaintenance } from './maintenance';
import { enrichCompany } from './company';
import { BatchBudget } from './ai';
import type { AllSettings, NotificationSettings } from '../settings-schema';

const log = createLogger('scheduler');

export const SCHEDULES = ['jobs', 'activity', 'news', 'discovery', 'recalc', 'digest', 'maintenance'] as const;
export type ScheduleKey = (typeof SCHEDULES)[number];

export const SCHEDULE_LABEL: Record<ScheduleKey, string> = {
  jobs: 'Job monitoring', activity: 'Company activity monitoring', news: 'Funding & news monitoring', discovery: 'Company discovery', recalc: 'Opportunity recalculation', digest: 'Daily digest', maintenance: 'Maintenance',
};

export function intervalMinutes(key: ScheduleKey, s: AllSettings): number | null {
  return ({ jobs: s.schedules.jobsMinutes, activity: s.schedules.activityMinutes, news: s.schedules.newsMinutes, discovery: s.schedules.discoveryMinutes, recalc: s.schedules.recalcMinutes, maintenance: s.schedules.maintenanceMinutes, digest: null } as Record<ScheduleKey, number | null>)[key];
}

// ───────────────────────── time zones (digest at a local clock time) ─────────────────────────

function tzOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(+at / 1000) * 1000;
}

export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz); // second pass handles DST boundaries
  return new Date(utc);
}

/** Next digest instant strictly after `after`, honouring local time, time zone and frequency (daily / weekdays / weekly = Mondays). */
export function nextDigestTime(after: Date, n: Pick<NotificationSettings, 'digestTime' | 'timezone' | 'frequency'>): Date {
  const [hh, mm] = n.digestTime.split(':').map(Number);
  const localDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: n.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).split('-').map(Number);
  const [y, m, d0] = localDay(after);
  for (let i = 0; i < 9; i++) {
    const day = new Date(Date.UTC(y, m - 1, d0 + i, 12));
    const [cy, cm, cd] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
    const dow = day.getUTCDay(); // 0 Sun … 6 Sat — calendar day is zone-independent here
    if (n.frequency === 'weekdays' && (dow === 0 || dow === 6)) continue;
    if (n.frequency === 'weekly' && dow !== 1) continue;
    const t = zonedToUtc(cy, cm, cd, hh, mm, n.timezone);
    if (+t > +after) return t;
  }
  return new Date(+after + 86_400_000);
}

// ───────────────────────── scheduling ─────────────────────────

async function enqueueIngest(keys: string[], db: Sql, minGapOverride = true): Promise<number> {
  let n = 0;
  for (const key of keys) {
    const c = getConnector(key);
    if (!c || c.kind === 'restricted') continue;
    const [cfg] = await db`select enabled, interval_minutes, last_run_at, next_allowed_at from source_configs where source_key = ${key}`;
    if (!cfg?.enabled) continue;
    // Per-source interval is a floor: a group schedule firing early never re-hits a source sooner than its own interval.
    if (minGapOverride && cfg.last_run_at && cfg.interval_minutes && Date.now() - +new Date(cfg.last_run_at) < cfg.interval_minutes * 60_000 * 0.9) continue;
    if (await enqueue('ingest', { sourceKey: key }, { dedupeKey: `ingest:${key}` }, db)) n++;
  }
  return n;
}

export async function runSchedule(key: ScheduleKey, db: Sql = sql()): Promise<number> {
  switch (key) {
    case 'jobs': return enqueueIngest(JOB_CONNECTORS, db);
    case 'activity': return enqueueIngest(ACTIVITY_CONNECTORS, db);
    case 'news': return enqueueIngest(NEWS_CONNECTORS, db);
    case 'discovery': return (await enqueue('discovery', {}, { dedupeKey: 'discovery' }, db)) ? 1 : 0;
    case 'recalc': return (await enqueue('recalc', {}, { dedupeKey: 'recalc' }, db)) ? 1 : 0;
    case 'digest': return (await enqueue('digest', {}, { dedupeKey: 'digest', maxAttempts: 3 }, db)) ? 1 : 0;
    case 'maintenance': return (await enqueue('maintenance', {}, { dedupeKey: 'maintenance' }, db)) ? 1 : 0;
  }
}

/** One scheduler pass: enqueue whatever is due and compute the next run. Idempotent and safe to call from several processes. */
export async function tick(now = new Date(), db: Sql = sql()): Promise<{ enqueued: Record<string, number> }> {
  const s = await getSettings();
  const enqueued: Record<string, number> = {};
  for (const key of SCHEDULES) {
    await db`insert into schedules (key) values (${key}) on conflict do nothing`;
    const [row] = await db`select * from schedules where key = ${key}`;
    if (!row || !row.enabled) continue;
    const due = !row.next_run_at || new Date(row.next_run_at) <= now;
    if (!due) continue;
    if (key === 'digest' && !s.notifications.digestEnabled) { await db`update schedules set next_run_at = ${nextDigestTime(now, s.notifications)}, last_status = 'disabled' where key = ${key}`; continue; }
    const first = !row.next_run_at;
    const next = key === 'digest' ? nextDigestTime(now, s.notifications) : new Date(+now + intervalMinutes(key, s)! * 60_000);
    // Claim the due slot with compare-and-set so two scheduler processes never both fire it. `last_run_at` is the token: it is only
    // ever written from a JS Date (ms precision), so it round-trips exactly — comparing next_run_at would be fragile (timestamptz is µs).
    const claimed = await db`update schedules set last_run_at = ${now}, next_run_at = ${next}, last_status = 'enqueued', last_error = null
      where key = ${key} and last_run_at is not distinct from ${row.last_run_at} and (next_run_at is null or next_run_at <= ${now})`;
    if (claimed.count === 0) continue;
    try {
      // On a fresh install the digest waits for its first scheduled time instead of firing immediately.
      enqueued[key] = key === 'digest' && first ? 0 : await runSchedule(key, db);
    } catch (e) {
      await db`update schedules set next_run_at = ${new Date(+now + 5 * 60_000)}, last_status = 'error', last_error = ${e instanceof Error ? e.message : String(e)} where key = ${key}`;
      log.error('schedule failed', { key, error: e instanceof Error ? e.message : e });
    }
  }
  return { enqueued };
}

// ───────────────────────── job handlers ─────────────────────────

export const HANDLERS: Record<string, (payload: Record<string, any>, db: Sql) => Promise<unknown>> = {
  async ingest(p, db) {
    const r = await runIngestion(p.sourceKey, { trigger: p.trigger ?? 'schedule', force: !!p.force }, db);
    // A run that fully failed is retried by the queue (with backoff); partial results are accepted.
    if (r.status === 'failed' && !p.noRetry) throw new Error(`${p.sourceKey}: ${r.message}`);
    return { status: r.status, inserted: r.inserted, duplicates: r.duplicates, errors: r.errors };
  },
  async discovery(_p, db) {
    const out: Record<string, unknown> = {};
    for (const key of DISCOVERY_CONNECTORS) {
      const [cfg] = await db`select enabled, interval_minutes, last_run_at from source_configs where source_key = ${key}`;
      if (!cfg?.enabled) continue;
      // Honour the source's own interval (the YC directory is a large file that changes slowly: weekly by default).
      if (cfg.last_run_at && cfg.interval_minutes && Date.now() - +new Date(cfg.last_run_at) < cfg.interval_minutes * 60_000 * 0.9) { out[key] = 'not due'; continue; }
      out[key] = (await runIngestion(key, { trigger: 'discovery' }, db)).status;
    }
    out.ai = await runAiDiscovery({ batch: new BatchBudget(2) }, db);
    return out;
  },
  async recalc(_p, db) {
    const pending = await analyzePending({}, db);
    const r = await refreshAll({ batch: new BatchBudget(20) }, db);
    const alerts = await notifyNewOpportunities(db);
    return { ...pending, ...r, alerts };
  },
  async digest(_p, db) { const r = await generateAndSendDigest({}, db); return { skipped: r.skipped, sent: r.notification?.status ?? null }; },
  async maintenance(_p, db) { return runMaintenance(db); },
  async enrich(p, db) {
    const r = await enrichCompany(p.companyId, db);
    await refreshCompany(p.companyId, {}, db);
    return r;
  },
};

export async function processOne(workerId: string, db: Sql = sql()): Promise<{ id: number; queue: string; ok: boolean; result?: unknown; error?: string } | null> {
  const job = await claimNext(workerId, db);
  if (!job) return null;
  const handler = HANDLERS[job.queue];
  try {
    if (!handler) throw new Error(`No handler for queue "${job.queue}"`);
    const result = await handler(job.payload, db);
    await complete(job.id, db);
    log.info('job done', { id: job.id, queue: job.queue, payload: job.payload, result });
    return { id: job.id, queue: job.queue, ok: true, result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const outcome = await fail(job as QueueJob, msg, db);
    log.warn('job failed', { id: job.id, queue: job.queue, outcome, error: msg });
    return { id: job.id, queue: job.queue, ok: false, error: msg };
  }
}

/** Runs the scheduler and drains due queue jobs for up to `budgetMs`. Used by the worker's HTTP-less fallback (/api/cron/tick). */
export async function runBudgeted(budgetMs: number, workerId = 'cron', db: Sql = sql()) {
  const t0 = Date.now();
  await recoverStale(20, db);
  const t = await tick(new Date(), db);
  const processed: { queue: string; ok: boolean }[] = [];
  while (Date.now() - t0 < budgetMs) {
    const r = await processOne(workerId, db);
    if (!r) break;
    processed.push({ queue: r.queue, ok: r.ok });
  }
  return { enqueued: t.enqueued, processed };
}

// ───────────────────────── status for the UI ─────────────────────────

export async function schedulerStatus(db: Sql = sql()) {
  const s = await getSettings();
  const rows = await db`select * from schedules`;
  const hb = await getSettingRow<{ at: string; pid?: number; host?: string; processed?: number; version?: string; mode?: 'worker' | 'cron'; expectedEveryMs?: number }>('worker_heartbeat');
  // A persistent worker beats every 30 s; a cron driver only every N minutes, so allow 2.5 intervals before calling it dead.
  const window = Math.max(120_000, (hb?.expectedEveryMs ?? 0) * 2.5);
  const alive = hb ? Date.now() - +new Date(hb.at) < window : false;
  const cron = hb?.mode === 'cron';
  const q = await queueStats(db);
  return {
    worker: {
      alive, mode: hb?.mode ?? 'worker', lastSeen: hb?.at ?? null, host: hb?.host ?? null, processed: hb?.processed ?? 0, everyMinutes: hb?.expectedEveryMs ? Math.round(hb.expectedEveryMs / 60_000) : null,
      note: alive ? (cron ? `Scheduler is running via cron ticks (every ~${Math.round((hb?.expectedEveryMs ?? 0) / 60_000)} min). Long jobs are limited by the function time limit.` : 'Worker is running.')
        : hb ? (cron ? 'No cron tick received recently — scheduled collection is NOT running. Check the cron job in your host.' : 'Worker has not checked in recently — scheduled collection is NOT running.')
        : 'No worker or cron tick has ever checked in — scheduled collection is NOT running. Start `npm run worker`, or schedule a call to /api/cron/tick (see docs/DEPLOYMENT.md).',
    },
    schedules: SCHEDULES.map((k) => {
      const r = rows.find((x) => x.key === k);
      return { key: k, label: SCHEDULE_LABEL[k], enabled: r?.enabled ?? true, intervalMinutes: intervalMinutes(k, s), lastRunAt: r?.last_run_at ?? null, nextRunAt: r?.next_run_at ?? null, lastStatus: r?.last_status ?? null, lastError: r?.last_error ?? null };
    }),
    queue: q,
  };
}

export async function setScheduleEnabled(key: ScheduleKey, enabled: boolean, db: Sql = sql()) {
  await db`insert into schedules (key, enabled) values (${key}, ${enabled}) on conflict (key) do update set enabled = excluded.enabled`;
}

export async function heartbeat(info: Record<string, unknown>) { await putSettingRow('worker_heartbeat', { at: new Date().toISOString(), ...info }); }
