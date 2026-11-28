import { z } from 'zod';
import { sql, type Sql } from '../db';
import { getConnector, targetSourceOf } from '../connectors';
import { createHttpClient, type HttpClient } from '../connectors/http';
import type { Connector, ConnectorTarget, NormalizedItem, RawItem } from '../connectors/types';
import { createLogger, type Logger } from '../lib/logger';
import { sha256 } from '../lib/text';
import { CompanyIndex } from './entity-match';
import { upsertActivity, analyzeActivity } from '../services/activity';
import { addDiscoveredCompany } from '../services/discovery';
import { analyzeJob, closeMissingJobs, upsertJob } from '../services/job';
import { refreshCompany } from '../services/opportunity';
import { BatchBudget } from '../services/ai';
import { getSettings } from '../services/settings';
import { ensureSourceConfigs } from '../services/source-registry';
import { notifyNewOpportunities } from '../services/notification';
import { hasEnv } from '../env';

const base = createLogger('ingest');

const urlSchema = z.string().url().refine((u) => /^https?:\/\//i.test(u), 'must be http(s)');
const jobSchema = z.object({ title: z.string().trim().min(2).max(300), url: urlSchema, externalId: z.string().min(1) });
const activitySchema = z.object({ url: urlSchema, externalId: z.string().min(1), title: z.string().nullable(), content: z.string().nullable() }).refine((a) => !!(a.title || a.content), 'needs a title or content');

export interface RunSummary {
  runId: string | null; sourceKey: string; status: 'success' | 'partial' | 'failed' | 'skipped'; message: string;
  targets: number; fetched: number; inserted: number; updated: number; duplicates: number; invalid: number; errors: number;
  newActivityIds: string[]; newJobIds: string[]; touchedCompanyIds: string[];
}

const empty = (key: string, status: RunSummary['status'], message: string): RunSummary => ({ runId: null, sourceKey: key, status, message, targets: 0, fetched: 0, inserted: 0, updated: 0, duplicates: 0, invalid: 0, errors: 0, newActivityIds: [], newJobIds: [], touchedCompanyIds: [] });

export async function loadTargets(c: Connector, config: Record<string, unknown>, db: Sql): Promise<ConnectorTarget[]> {
  if (targetSourceOf(c) === 'company_sources') {
    const rows = await db`select cs.id, cs.company_id, cs.identifier, cs.url, cs.config, co.name from company_sources cs join companies co on co.id = cs.company_id
      where cs.source_key = ${c.key} and cs.enabled and co.tracking_status in ('watchlist','tracking','priority') order by cs.last_checked_at asc nulls first`;
    return rows.map((r) => ({ companySourceId: r.id, companyId: r.company_id, companyName: r.name, identifier: r.identifier, url: r.url, config: r.config }));
  }
  if (targetSourceOf(c) === 'tracked_companies') {
    const max = Number(config.maxCompaniesPerRun ?? 15);
    const rows = await db`select id, name from companies where tracking_status in ('watchlist','tracking','priority') order by (tracking_status = 'priority') desc, last_monitored_at asc nulls first limit ${max}`;
    return rows.map((r) => ({ companyId: r.id, companyName: r.name, identifier: r.name, config: {} }));
  }
  return [];
}

export function runnable(c: Connector): { ok: boolean; reason?: string } {
  if (c.restriction) return { ok: false, reason: `restricted: ${c.restriction.reason}` };
  if (c.requiredEnv && !hasEnv(c.requiredEnv)) return { ok: false, reason: `missing credentials: ${c.requiredEnv.filter((n) => !process.env[n]).join(', ')}` };
  return { ok: true };
}

/**
 * Source Scheduler → Connector → Raw Data → Normalisation → Entity Matching → Deduplication → Validation → Database.
 * (AI classification / signals / scoring run afterwards in `runIngestion`.) One failing target or item never aborts the run.
 */
export async function runSource(key: string, opts: { trigger?: 'schedule' | 'manual' | 'discovery'; http?: HttpClient; force?: boolean } = {}, db: Sql = sql()): Promise<RunSummary> {
  const c = getConnector(key);
  if (!c) return empty(key, 'failed', `Unknown source ${key}`);
  await ensureSourceConfigs(db);
  const [cfg] = await db`select * from source_configs where source_key = ${key}`;
  const trigger = opts.trigger ?? 'schedule';
  const ok = runnable(c);
  if (!ok.ok) return empty(key, 'skipped', ok.reason!);
  if (!opts.force && !cfg.enabled) return empty(key, 'skipped', 'source disabled');
  if (!opts.force && cfg.next_allowed_at && new Date(cfg.next_allowed_at) > new Date()) return empty(key, 'skipped', `circuit open until ${new Date(cfg.next_allowed_at).toISOString()} after repeated failures`);

  const [run] = await db`insert into ingestion_runs (source_key, trigger) values (${key}, ${trigger}) returning id`;
  const runId = run.id as string;
  const buffer: { level: 'debug' | 'info' | 'warn' | 'error'; message: string; data?: unknown }[] = [];
  const log: Logger = createLogger(`ingest:${key}`, (level, message, data) => { if (level !== 'debug') buffer.push({ level, message, data }); });
  const sum = empty(key, 'success', '');
  sum.runId = runId;
  const touched = new Set<string>();
  const config = { ...(c.defaultConfig ?? {}), ...(cfg.config as object) };
  const http = opts.http ?? createHttpClient({ minIntervalMs: c.minIntervalMs });
  let fatal: string | null = null;

  try {
    const targets = await loadTargets(c, config, db);
    sum.targets = targets.length;
    if (c.needsTargets && targets.length === 0) { sum.status = 'skipped'; sum.message = 'no targets configured'; }
    else {
      const fetched = await c.fetch({ http, targets, config, log, now: new Date(), since: cfg.last_success_at });
      sum.fetched = fetched.items.length;
      sum.errors = fetched.errors.length;
      for (const e of fetched.errors) log.warn(`target failed: ${e.target ?? ''} — ${e.message}`, e);
      const index = await CompanyIndex.load(db);
      const seenJobs = new Map<string, { companyId: string; ids: string[] }>(); // `${companyId}` → external ids seen this run
      const failedTargets = new Set(fetched.errors.map((e) => e.target));

      for (const raw of fetched.items) {
        try { await processRaw(raw, c, { db, index, sum, touched, seenJobs, log }); }
        catch (e) { sum.errors++; log.error(`item failed: ${raw.externalId} — ${e instanceof Error ? e.message : e}`); }
      }

      // Close listings that vanished — only for targets that fetched cleanly.
      if (c.group === 'jobs' || c.key === 'careers_page') {
        for (const t of targets) {
          if (!t.companyId || failedTargets.has(t.identifier)) continue;
          const seen = seenJobs.get(t.companyId)?.ids ?? [];
          const r = await closeMissingJobs(t.companyId, c.key === 'careers_page' ? 'careers_page' : c.key, seen, db);
          if (r.skipped) log.warn(`board for ${t.companyName ?? t.identifier} returned no jobs but had several open; not closing (possible API glitch)`);
          else if (r.closed) { sum.updated += r.closed; touched.add(t.companyId); log.info(`closed ${r.closed} vanished listing(s) for ${t.companyName ?? t.identifier}`); }
        }
      }
      // Per-target bookkeeping
      for (const t of targets) {
        if (t.companySourceId) {
          const err = fetched.errors.find((e) => e.target === t.identifier);
          await db`update company_sources set last_checked_at = now(), last_status = ${err ? 'failed' : 'ok'}, last_error = ${err?.message ?? null} where id = ${t.companySourceId}`;
        }
        if (t.companyId) await db`update companies set last_monitored_at = now() where id = ${t.companyId}`;
      }
      const allFailed = sum.targets > 0 && fetched.errors.length >= sum.targets && fetched.items.length === 0;
      sum.status = allFailed ? 'failed' : fetched.errors.length || sum.invalid ? 'partial' : 'success';
      sum.message = allFailed ? `all ${sum.targets} target(s) failed: ${fetched.errors[0]?.message}` : `${sum.fetched} fetched, ${sum.inserted} new, ${sum.duplicates} duplicates`;
      if (allFailed) fatal = fetched.errors[0]?.message ?? 'all targets failed';
    }
  } catch (e) {
    fatal = e instanceof Error ? e.message : String(e);
    sum.status = 'failed'; sum.message = fatal; sum.errors++;
    log.error(`run failed: ${fatal}`);
  }

  sum.touchedCompanyIds = [...touched];
  const failures = sum.status === 'failed' ? (cfg.consecutive_failures as number) + 1 : 0;
  const backoffMin = sum.status === 'failed' ? Math.min(720, 15 * 2 ** (failures - 1)) : 0;
  await db`update ingestion_runs set status = ${sum.status}, finished_at = now(), targets = ${sum.targets}, fetched = ${sum.fetched}, inserted = ${sum.inserted}, updated = ${sum.updated}, duplicates = ${sum.duplicates}, invalid = ${sum.invalid}, errors = ${sum.errors}, error_message = ${fatal}, details = ${db.json({ http: http.stats } as never)} where id = ${runId}`;
  if (sum.status !== 'skipped') {
    await db`update source_configs set last_run_at = now(), last_status = ${sum.status}, last_error = ${fatal}, consecutive_failures = ${failures},
      last_success_at = ${sum.status === 'failed' ? db`last_success_at` : db`now()`}, next_allowed_at = ${backoffMin ? new Date(Date.now() + backoffMin * 60_000) : null} where source_key = ${key}`;
  }
  for (const b of buffer.slice(0, 200)) await db`insert into ingestion_logs (run_id, level, message, data) values (${runId}, ${b.level}, ${b.message.slice(0, 1000)}, ${b.data === undefined ? null : db.json(b.data as never)})`;
  base.info(`${key}: ${sum.status} — ${sum.message}`);
  return sum;
}

interface ProcCtx { db: Sql; index: CompanyIndex; sum: RunSummary; touched: Set<string>; seenJobs: Map<string, { companyId: string; ids: string[] }>; log: Logger }

async function processRaw(raw: RawItem, c: Connector, ctx: ProcCtx) {
  const { db, sum, log } = ctx;
  // Raw Data stage: keep the payload for provenance / reprocessing.
  const payloadJson = JSON.stringify(raw.payload ?? null);
  const hash = sha256(payloadJson);
  const [rr] = await db`insert into raw_records (source_key, external_id, url, payload, content_hash) values (${c.key}, ${raw.externalId}, ${raw.url}, ${db.json(raw.payload as never)}, ${hash})
    on conflict (source_key, external_id) do update set payload = excluded.payload, content_hash = excluded.content_hash, fetched_at = now(), url = excluded.url returning id`;
  for (const item of c.normalize(raw)) await processItem(item, c, rr.id, ctx, raw);
  await db`update raw_records set processed_at = now() where id = ${rr.id}`;
  void log; void sum;
}

export async function processItem(item: NormalizedItem, c: { key: string }, rawId: string | null, ctx: ProcCtx, raw?: RawItem) {
  const { db, index, sum, touched, seenJobs, log } = ctx;
  if (item.kind === 'job') {
    const v = jobSchema.safeParse({ title: item.title, url: item.url, externalId: item.externalId });
    if (!v.success) { sum.invalid++; log.warn(`invalid job dropped: ${v.error.issues[0]?.message}`, { externalId: item.externalId }); return; }
    const companyId = item.companyId ?? (item.companyHint ? index.match(item.companyHint)?.id : null);
    if (!companyId) { sum.invalid++; log.warn('job has no resolvable company; dropped', { title: item.title }); return; }
    const r = await upsertJob(item, companyId, c.key, db);
    const bucket = seenJobs.get(companyId) ?? { companyId, ids: [] };
    bucket.ids.push(item.externalId); seenJobs.set(companyId, bucket);
    touched.add(companyId);
    if (r.inserted) { if (r.duplicateOf) sum.duplicates++; else sum.inserted++; sum.newJobIds.push(r.id); }
    else { sum.updated++; if (r.contentChanged) sum.newJobIds.push(r.id); }
  } else if (item.kind === 'activity') {
    const v = activitySchema.safeParse({ url: item.url, externalId: item.externalId, title: item.title, content: item.content });
    if (!v.success) { sum.invalid++; log.warn(`invalid activity dropped: ${v.error.issues[0]?.message}`, { externalId: item.externalId }); return; }
    const companyId = item.companyId ?? (item.companyHint ? index.match(item.companyHint)?.id ?? null : null);
    const r = await upsertActivity(item, companyId ?? null, c.key, rawId, db);
    if (r.inserted) { if (r.duplicateOf) sum.duplicates++; else { sum.inserted++; sum.newActivityIds.push(r.id); } }
    else sum.updated++;
    if (companyId) touched.add(companyId);
  } else if (item.kind === 'source_hint') {
    await db`insert into company_sources (company_id, source_key, identifier, url, origin) values (${item.companyId}, ${item.sourceKey}, ${item.identifier}, ${item.url}, 'autodetected') on conflict (company_id, source_key, identifier) do nothing`;
    if (item.replacesSourceId) await db`update company_sources set enabled = false where id = ${item.replacesSourceId} and identifier <> ${item.identifier}`;
    log.info(`discovered ${item.sourceKey}:${item.identifier} for company`, { companyId: item.companyId });
  } else if (item.kind === 'company_lead') {
    const r = await addDiscoveredCompany({ name: item.name, website: item.website, description: item.description, location: item.location, stageHint: item.stageHint, sectors: item.sectors, reason: item.reason, sourceUrl: item.sourceUrl, via: c.key }, db);
    if (r.created) { sum.inserted++; } else sum.duplicates++;
  }
  void raw;
}

// ───────────────────────── orchestration: ingest → analyse → score ─────────────────────────

export interface IngestionResult extends RunSummary { analyzedActivities: number; analyzedJobs: number; refreshedCompanies: number }

/** Full cycle for one source: collect, analyse new items (AI/heuristic), extract signals, recompute scores for touched companies. */
export async function runIngestion(key: string, opts: { trigger?: 'schedule' | 'manual' | 'discovery'; http?: HttpClient; force?: boolean } = {}, db: Sql = sql()): Promise<IngestionResult> {
  const sum = await runSource(key, opts, db);
  const settings = await getSettings();
  const batch = new BatchBudget(settings.ai.maxCallsPerBatch);
  const index = await CompanyIndex.load(db);
  const touched = new Set(sum.touchedCompanyIds);
  let aA = 0; let aJ = 0;
  for (const id of sum.newActivityIds) {
    try { const r = await analyzeActivity(id, { batch, index }, db); if (r) { aA++; if (r.companyId) touched.add(r.companyId); if (r.discoveredCompanyId) touched.add(r.discoveredCompanyId); } }
    catch (e) { base.error('analyzeActivity failed', { id, error: e instanceof Error ? e.message : String(e) }); await db`update activities set analysis_status = 'failed' where id = ${id}`; }
  }
  for (const id of sum.newJobIds) {
    try { await analyzeJob(id, { batch, force: true }, db); aJ++; } catch (e) { base.error('analyzeJob failed', { id, error: e instanceof Error ? e.message : String(e) }); }
  }
  let refreshed = 0;
  for (const id of touched) {
    try { await refreshCompany(id, { batch }, db); refreshed++; } catch (e) { base.error('refreshCompany failed', { id, error: e instanceof Error ? e.message : String(e) }); }
  }
  try { await notifyNewOpportunities(db); } catch (e) { base.error('instant alerts failed', { error: e instanceof Error ? e.message : String(e) }); }
  return { ...sum, analyzedActivities: aA, analyzedJobs: aJ, refreshedCompanies: refreshed };
}

/** Picks up anything left unanalysed (e.g. after a crash) and upgrades rule-based job assessments with AI when a provider is configured. */
export async function analyzePending(opts: { limit?: number } = {}, db: Sql = sql()) {
  const settings = await getSettings();
  const batch = new BatchBudget(settings.ai.maxCallsPerBatch);
  const limit = opts.limit ?? 100;
  const acts = await db`select id from activities where analysis_status = 'pending' and duplicate_of is null order by collected_at desc limit ${limit}`;
  const index = await CompanyIndex.load(db);
  const touched = new Set<string>();
  let a = 0; let j = 0;
  for (const r of acts) { try { const x = await analyzeActivity(r.id, { batch, index }, db); if (x?.companyId) touched.add(x.companyId); a++; } catch { await db`update activities set analysis_status = 'failed' where id = ${r.id}`; } }
  const jobs = await db`select id from jobs where analysis is null and status = 'open' limit ${limit}`;
  for (const r of jobs) { try { await analyzeJob(r.id, { batch }, db); j++; } catch { /* retried next cycle */ } }
  const upgrade = await db`select id from jobs where analysis_source = 'heuristic' and not excluded and status = 'open' and duplicate_of is null and description is not null order by role_tier asc nulls last, first_seen_at desc limit 15`;
  for (const r of upgrade) { if (batch.used >= batch.max) break; try { await analyzeJob(r.id, { batch, force: true }, db); j++; } catch { /* ignore */ } }
  for (const id of touched) { try { await refreshCompany(id, { batch }, db); } catch { /* logged inside */ } }
  return { activities: a, jobs: j };
}

// ───────────────────────── manual capture (LinkedIn etc.) ─────────────────────────

import { captureToNormalized, type LinkedInCapture } from '../connectors/linkedin';

export const captureSchema = z.object({
  url: urlSchema, text: z.string().trim().min(10).max(20000), author: z.string().max(200).optional().nullable(), authorTitle: z.string().max(200).optional().nullable(),
  companyId: z.string().uuid().optional().nullable(), companyName: z.string().max(200).optional().nullable(),
  kind: z.enum(['post', 'article', 'job', 'announcement']).optional(), publishedAt: z.string().optional().nullable(), isLeader: z.boolean().optional(),
});

/** User-pasted content (e.g. a LinkedIn post). Same pipeline as automated sources: dedupe → AI/heuristic analysis → signals → rescoring. */
export async function captureManually(input: z.infer<typeof captureSchema>, db: Sql = sql()) {
  const cap = captureSchema.parse(input) as LinkedInCapture;
  await ensureSourceConfigs(db);
  const [run] = await db`insert into ingestion_runs (source_key, trigger) values ('linkedin_manual', 'capture') returning id`;
  const sum = empty('linkedin_manual', 'success', 'manual capture'); sum.runId = run.id;
  const item = captureToNormalized(cap);
  const index = await CompanyIndex.load(db);
  const ctx: ProcCtx = { db, index, sum, touched: new Set(), seenJobs: new Map(), log: base };
  if (cap.companyName && !cap.companyId && item.kind === 'activity') {
    const m = index.match({ name: cap.companyName });
    if (m) item.companyId = m.id;
  }
  const payload = cap as unknown;
  const [rr] = await db`insert into raw_records (source_key, external_id, url, payload, content_hash) values ('linkedin_manual', ${item.kind === 'activity' ? item.externalId : 'x'}, ${cap.url}, ${db.json(payload as never)}, ${sha256(JSON.stringify(payload))})
    on conflict (source_key, external_id) do update set payload = excluded.payload, fetched_at = now() returning id`;
  await processItem(item, { key: 'linkedin_manual' }, rr.id, ctx);
  await db`update ingestion_runs set status = 'success', finished_at = now(), fetched = 1, inserted = ${sum.inserted}, duplicates = ${sum.duplicates}, invalid = ${sum.invalid} where id = ${run.id}`;
  const batch = new BatchBudget(5);
  let analysis = null; let activityId = sum.newActivityIds[0] ?? null;
  if (!activityId && item.kind === 'activity') {
    const [e] = await db`select id from activities where source_key = 'linkedin_manual' and external_id = ${item.externalId}`;
    activityId = e?.id ?? null;
  }
  if (sum.newActivityIds[0]) {
    analysis = await analyzeActivity(sum.newActivityIds[0], { batch, index }, db);
    if (analysis?.companyId) await refreshCompany(analysis.companyId, { batch }, db);
  }
  return { activityId, inserted: sum.inserted > 0, duplicate: sum.duplicates > 0, analysis };
}
