import { z } from 'zod';
import { sql } from '../db';
import { env } from '../env';
import { authConfig, checkPassword, clearCookie, recordFailure, recordSuccess, sessionCookie, signSession, throttleState } from '../auth';
import { badRequest, bool, del, get, json, list, notFound, num, patch, post, put, HttpErr } from './router';
import { SETTINGS_SCHEMAS, type SettingsKey } from '../settings-schema';
import { getSettings, updateSettings } from '../services/settings';
import { addFunding, addSource, addToList, createCompany, createList, deleteCategory, deleteCompany, deleteList, enrichCompany, getCompany, importCompaniesCsv, listCategories, listCompanies, listLists, removeFromList, removeSource, toggleSource, updateCompany, upsertCategory, companyInputSchema, companyPatchSchema } from '../services/company';
import { listJobs, getJob, setJobStatus } from '../services/job';
import { listActivities, getActivity, setActivityFlags } from '../services/activity';
import { captureManually, captureSchema, runIngestion } from '../ingestion/pipeline';
import { listReviewQueue, decideCompany, runAiDiscovery } from '../services/discovery';
import { listOpportunities, getOpportunity, setOpportunityStatus, refreshCompany, refreshAll } from '../services/opportunity';
import { listSignals, dismissSignal } from '../services/signal';
import { contactInputSchema, deleteContact, listContacts, updateContact, upsertContact } from '../services/people';
import { generateOutreach, listOutreach, updateOutreach } from '../services/outreach';
import { addPipelineNote, createFromOpportunity, createPipelineRecord, deletePipelineRecord, getPipelineRecord, listPipeline, pipelineInputSchema, pipelineOverview, pipelinePatchSchema, updatePipelineRecord } from '../services/crm';
import { globalSearch, SEARCH_TYPES, type SearchType } from '../services/search';
import { describeSources, recentRuns, runLogs, updateSourceConfig } from '../services/source-registry';
import { SCHEDULES, heartbeat, runBudgeted, runSchedule, schedulerStatus, setScheduleEnabled, type ScheduleKey } from '../services/scheduler';
import { buildDigest, generateAndSendDigest, inbox, listNotifications, markRead, renderDigest, sendEmail } from '../services/notification';
import { enqueue } from '../services/queue';
import { exportAll, purge, type PurgeScope } from '../services/maintenance';
import { radarData } from '../services/radar';
import { hasDemo, removeDemo, seedDemo } from '../demo';
import { aiStatus } from '../services/ai';
import { OUTREACH_KINDS, JOB_USER_STATUSES, OPP_STATUSES, PIPELINE_STAGES } from '../domain';
import { getConnector } from '../connectors';
import { pickEmailProvider } from '../email/providers';
import { analyzePending } from '../ingestion/pipeline';

const uuid = z.string().uuid();
const id = (p: Record<string, string>, k = 'id') => { if (!uuid.safeParse(p[k]).success) throw notFound(); return p[k]; };

// ───────────────────────── auth / health / cron (public) ─────────────────────────

post('/auth/login', async (c) => {
  const cfg = authConfig();
  if (!cfg.ok) throw new HttpErr(503, `Server is not configured: ${cfg.reason}. Set APP_PASSWORD and SESSION_SECRET.`);
  if (cfg.disabled) return { ok: true, disabled: true };
  const ip = c.req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';
  const t = throttleState(ip);
  if (t.blocked) throw new HttpErr(429, `Too many attempts. Try again in ${Math.ceil(t.retryAfter / 60)} minute(s).`, { retryAfter: t.retryAfter });
  const { password } = z.object({ password: z.string().max(500) }).parse(await c.json());
  if (!(await checkPassword(password))) {
    recordFailure(ip);
    await new Promise((r) => setTimeout(r, process.env.VITEST ? 0 : 500));
    throw new HttpErr(401, 'Incorrect password');
  }
  recordSuccess(ip);
  return json({ ok: true }, { headers: { 'set-cookie': sessionCookie(await signSession()) } });
}, { auth: false });

post('/auth/logout', async () => json({ ok: true }, { headers: { 'set-cookie': clearCookie() } }), { auth: false });

get('/health', async () => {
  let db = false; try { await sql()`select 1`; db = true; } catch { /* reported below */ }
  return json({ ok: db, db, auth: authConfig().ok, time: new Date().toISOString() }, { status: db ? 200 : 503 });
}, { auth: false });

/** Fallback driver for hosts without a persistent worker (e.g. GitHub Actions / Vercel Cron hitting this URL). Requires CRON_SECRET. */
const cronTick = async (c: import('./router').Ctx) => {
  const header = c.req.headers.get('authorization') ?? '';
  if (!env.cronSecret || header !== `Bearer ${env.cronSecret}`) throw new HttpErr(401, 'Unauthorized');
  const everyMin = Math.min(1440, Math.max(1, num(c.q.get('every'), 15) ?? 15));
  // Record liveness FIRST so the UI is truthful even if a long job is cut off by the function time limit.
  await heartbeat({ mode: 'cron', host: 'cron', expectedEveryMs: everyMin * 60_000 });
  return runBudgeted(Math.min(55_000, num(c.q.get('budgetMs'), 45_000) ?? 45_000), 'cron');
};
// Vercel Cron issues GET with `Authorization: Bearer $CRON_SECRET`; other schedulers (GitHub Actions, curl) can POST.
get('/cron/tick', cronTick, { auth: false });
post('/cron/tick', cronTick, { auth: false });

// ───────────────────────── dashboard / search / system ─────────────────────────

get('/radar', async () => radarData());
get('/search', async (c) => {
  const types = list(c.q.get('types'))?.filter((t): t is SearchType => (SEARCH_TYPES as readonly string[]).includes(t));
  return globalSearch(c.q.get('q') ?? '', { types, limit: num(c.q.get('limit'), 8), companyId: c.q.get('company') ?? undefined });
});

get('/system', async () => {
  const [sched, sources] = await Promise.all([schedulerStatus(), describeSources()]);
  const s = await getSettings();
  return { worker: sched.worker, ai: aiStatus(), email: { provider: pickEmailProvider(s.notifications.provider)?.name ?? null, configured: !!pickEmailProvider(s.notifications.provider), to: s.notifications.emailTo || null }, demo: await hasDemo(), sources: sources.length, authConfigured: authConfig().ok };
});
post('/system/rescore', async () => { const r = await refreshAll(); const p = await analyzePending(); return { ...r, ...p }; });
post('/demo', async () => seedDemo());
del('/demo', async () => removeDemo());
get('/export', async () => {
  const data = await exportAll();
  return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="gtm-radar-export-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' } });
});
post('/purge', async (c) => {
  const body = z.object({ scope: z.enum(['activities', 'jobs', 'signals', 'outreach', 'discovery_rejected', 'everything']), confirm: z.literal('DELETE') }).parse(await c.json());
  return purge(body.scope as PurgeScope);
});

// ───────────────────────── settings ─────────────────────────

get('/settings', async () => getSettings());
put('/settings/:key', async (c) => {
  const key = c.params.key as SettingsKey;
  if (!(key in SETTINGS_SCHEMAS)) throw notFound('Unknown settings section');
  return updateSettings(key, await c.json());
});

// ───────────────────────── companies ─────────────────────────

get('/companies', async (c) => listCompanies({
  q: c.q.get('q') ?? undefined, tracking: list(c.q.get('tracking')), stage: list(c.q.get('stage')), category: c.q.get('category') ?? undefined, list: c.q.get('list') ?? undefined,
  city: c.q.get('city') ?? undefined, minFit: num(c.q.get('minFit')), sort: (c.q.get('sort') as never) ?? undefined, limit: num(c.q.get('limit')), offset: num(c.q.get('offset')), includeArchived: bool(c.q.get('archived')),
}));
post('/companies', async (c) => { const r = await createCompany(companyInputSchema.parse(await c.json())); if (r.created) await refreshCompany(r.id, { fitOnly: true }); return json(r, { status: r.created ? 201 : 200 }); });
post('/companies/import', async (c) => {
  const ct = c.req.headers.get('content-type') ?? '';
  const csv = ct.includes('json') ? z.object({ csv: z.string().max(5_000_000) }).parse(await c.json()).csv : await c.text();
  const rep = await importCompaniesCsv(csv);
  for (const cid of rep.ids.slice(0, 200)) await refreshCompany(cid, { fitOnly: true }).catch(() => null);
  return rep;
});
get('/companies/:id', async (c) => (await getCompany(id(c.params))) ?? (() => { throw notFound('Company not found'); })());
patch('/companies/:id', async (c) => { const r = await updateCompany(id(c.params), companyPatchSchema.parse(await c.json())); if (!r) throw notFound('Company not found'); await refreshCompany(r.id, { fitOnly: r.tracking_status === 'pending_review' }); return getCompany(r.id); });
del('/companies/:id', async (c) => { if (!(await deleteCompany(id(c.params)))) throw notFound('Company not found'); return { ok: true }; });
post('/companies/:id/enrich', async (c) => { const r = await enrichCompany(id(c.params)); await refreshCompany(id(c.params)); return r; });
post('/companies/:id/refresh', async (c) => refreshCompany(id(c.params)));
post('/companies/:id/sources', async (c) => {
  const b = z.object({ source_key: z.string().min(1).max(50), identifier: z.string().min(1).max(500), url: z.string().url().optional().nullable() }).parse(await c.json());
  const conn = getConnector(b.source_key);
  if (!conn || conn.kind === 'restricted' || conn.kind === 'manual') throw badRequest('That source type cannot be attached to a company.');
  return json(await addSource(id(c.params), b.source_key, b.identifier, b.url), { status: 201 });
});
patch('/company-sources/:id', async (c) => { await toggleSource(id(c.params), z.object({ enabled: z.boolean() }).parse(await c.json()).enabled); return { ok: true }; });
del('/company-sources/:id', async (c) => { await removeSource(id(c.params)); return { ok: true }; });
const fundingSchema = z.object({
  round: z.enum(['pre_seed', 'seed', 'series_a', 'series_b', 'series_c', 'series_d_plus', 'bridge', 'debt', 'grant', 'accelerator', 'strategic', 'unknown']),
  amount_usd: z.number().nullable().optional(), amount_text: z.string().nullable().optional(), announced_on: z.string().nullable().optional(),
  investors: z.array(z.string()).optional(), lead_investor: z.string().nullable().optional(), source_url: z.string().url().nullable().optional(),
});
post('/companies/:id/funding', async (c) => {
  // Entered by the user, citing a source if they have one: marked verified only when a source URL is given.
  const b = fundingSchema.parse(await c.json());
  const r = await addFunding(id(c.params), { ...b, verified: !!b.source_url });
  await refreshCompany(id(c.params));
  return json(r, { status: 201 });
});

get('/lists', async () => listLists());
post('/lists', async (c) => { const b = z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(500).optional(), color: z.string().max(20).optional() }).parse(await c.json()); return json(await createList(b.name, b.description, b.color), { status: 201 }); });
del('/lists/:id', async (c) => { await deleteList(id(c.params)); return { ok: true }; });
put('/lists/:id/companies/:companyId', async (c) => { await addToList(id(c.params), id(c.params, 'companyId')); return { ok: true }; });
del('/lists/:id/companies/:companyId', async (c) => { await removeFromList(id(c.params), id(c.params, 'companyId')); return { ok: true }; });

get('/categories', async () => listCategories());
post('/categories', async (c) => json(await upsertCategory(z.object({ name: z.string().trim().min(1).max(100), tier: z.enum(['primary', 'secondary']).optional(), keywords: z.array(z.string()).optional() }).parse(await c.json())), { status: 201 }));
patch('/categories/:id', async (c) => upsertCategory({ id: id(c.params), ...z.object({ name: z.string().trim().min(1).max(100), tier: z.enum(['primary', 'secondary']).optional(), keywords: z.array(z.string()).optional(), active: z.boolean().optional() }).parse(await c.json()) }));
del('/categories/:id', async (c) => { await deleteCategory(id(c.params)); return { ok: true }; });

// ───────────────────────── discovery ─────────────────────────

get('/discover', async () => ({ queue: await listReviewQueue() }));
post('/discover/run', async (c) => {
  const body = z.object({ source: z.string().optional() }).parse(await c.json());
  const out: Record<string, unknown> = {};
  const src = body.source ?? 'all';
  if (src === 'all' || src === 'yc_directory') out.yc_directory = (await runIngestion('yc_directory', { trigger: 'discovery', force: true })).message;
  if (src === 'all' || src === 'funding_rss') out.funding_rss = (await runIngestion('funding_rss', { trigger: 'discovery', force: true })).message;
  if (src === 'all' || src === 'ai') out.ai = await runAiDiscovery();
  return out;
});
post('/discover/:id/decision', async (c) => {
  const { decision } = z.object({ decision: z.enum(['approve', 'priority', 'watchlist', 'reject']) }).parse(await c.json());
  const r = await decideCompany(id(c.params), decision);
  if (!r) throw notFound('Company is not awaiting review');
  return r;
});

// ───────────────────────── activity ─────────────────────────

get('/activities', async (c) => listActivities({
  q: c.q.get('q') ?? undefined, companyId: c.q.get('company') ?? undefined, category: c.q.get('category') ?? undefined, signalType: c.q.get('signal') ?? undefined, sourceType: c.q.get('sourceType') ?? undefined,
  source: c.q.get('source') ?? undefined, from: c.q.get('from') ?? undefined, to: c.q.get('to') ?? undefined, minRelevance: num(c.q.get('minRelevance')), reviewed: bool(c.q.get('reviewed')), saved: bool(c.q.get('saved')),
  industry: c.q.get('industry') ?? undefined, sort: (c.q.get('sort') as never) ?? undefined, limit: num(c.q.get('limit')), offset: num(c.q.get('offset')), includeNoise: bool(c.q.get('noise')),
}));
get('/activities/:id', async (c) => (await getActivity(id(c.params))) ?? (() => { throw notFound(); })());
patch('/activities/:id', async (c) => { await setActivityFlags(id(c.params), z.object({ reviewed: z.boolean().optional(), saved: z.boolean().optional() }).parse(await c.json())); return { ok: true }; });
post('/activities/capture', async (c) => captureManually(captureSchema.parse(await c.json())));

// ───────────────────────── jobs ─────────────────────────

get('/jobs', async (c) => listJobs({
  q: c.q.get('q') ?? undefined, view: (c.q.get('view') as never) ?? undefined, companyId: c.q.get('company') ?? undefined, stage: list(c.q.get('stage')), category: c.q.get('industry') ?? undefined, location: c.q.get('location') ?? undefined,
  seniority: list(c.q.get('seniority')), source: c.q.get('source') ?? undefined, minScore: num(c.q.get('minScore')), postedWithinDays: num(c.q.get('postedWithin')), includeFiltered: bool(c.q.get('filtered')),
  sort: (c.q.get('sort') as never) ?? undefined, limit: num(c.q.get('limit')), offset: num(c.q.get('offset')), status: c.q.get('status') ?? undefined,
}));
get('/jobs/:id', async (c) => (await getJob(id(c.params))) ?? (() => { throw notFound('Job not found'); })());
patch('/jobs/:id', async (c) => { const { status } = z.object({ status: z.enum(JOB_USER_STATUSES) }).parse(await c.json()); return (await setJobStatus(id(c.params), status)) ?? (() => { throw notFound(); })(); });

// ───────────────────────── opportunities / signals ─────────────────────────

get('/opportunities', async (c) => listOpportunities({ kind: (c.q.get('kind') as never) ?? undefined, status: c.q.get('status') ?? undefined, minScore: num(c.q.get('minScore')), companyId: c.q.get('company') ?? undefined, limit: num(c.q.get('limit')), offset: num(c.q.get('offset')), includeDismissed: bool(c.q.get('dismissed')), q: c.q.get('q') ?? undefined, evidence: c.q.get('evidence') ?? undefined }));
get('/opportunities/:id', async (c) => (await getOpportunity(id(c.params))) ?? (() => { throw notFound('Opportunity not found'); })());
patch('/opportunities/:id', async (c) => { const b = z.object({ status: z.enum(OPP_STATUSES), reason: z.string().max(500).optional() }).parse(await c.json()); return (await setOpportunityStatus(id(c.params), b.status, b.reason)) ?? (() => { throw notFound(); })(); });
post('/opportunities/:id/outreach', async (c) => {
  const b = z.object({ contactId: uuid.nullable().optional(), kinds: z.array(z.enum(OUTREACH_KINDS)).optional() }).parse(await c.json());
  try { return await generateOutreach(id(c.params), b); } catch (e) { if (e instanceof Error && /No supporting signal|not found/.test(e.message)) throw badRequest(e.message); throw e; }
});
post('/opportunities/:id/pipeline', async (c) => json(await createFromOpportunity(id(c.params)), { status: 201 }));
get('/signals', async (c) => listSignals({ group: c.q.get('group') ?? undefined, polarity: c.q.get('polarity') ?? undefined, companyId: c.q.get('company') ?? undefined, days: num(c.q.get('days')), limit: num(c.q.get('limit')) }));
patch('/signals/:id', async (c) => { await dismissSignal(id(c.params), z.object({ dismissed: z.boolean() }).parse(await c.json()).dismissed); return { ok: true }; });

// ───────────────────────── people / outreach / pipeline ─────────────────────────

get('/contacts', async (c) => listContacts({ q: c.q.get('q') ?? undefined, companyId: c.q.get('company') ?? undefined, role: c.q.get('role') ?? undefined, outreach: c.q.get('outreach') ?? undefined, leadership: bool(c.q.get('leadership')), limit: num(c.q.get('limit')), offset: num(c.q.get('offset')) }));
post('/contacts', async (c) => json(await upsertContact(contactInputSchema.parse(await c.json())), { status: 201 }));
patch('/contacts/:id', async (c) => (await updateContact(id(c.params), contactInputSchema.partial().parse(await c.json()))) ?? (() => { throw notFound(); })());
del('/contacts/:id', async (c) => { if (!(await deleteContact(id(c.params)))) throw notFound(); return { ok: true }; });

get('/outreach', async (c) => listOutreach({ companyId: c.q.get('company') ?? undefined, opportunityId: c.q.get('opportunity') ?? undefined, status: c.q.get('status') ?? undefined }));
patch('/outreach/:id', async (c) => (await updateOutreach(id(c.params), z.object({ body: z.string().min(1).max(10000).optional(), subject: z.string().max(300).nullable().optional(), status: z.enum(['draft', 'approved', 'sent_manually', 'discarded']).optional() }).parse(await c.json()))) ?? (() => { throw notFound(); })());

get('/pipeline', async () => ({ records: await listPipeline(), overview: await pipelineOverview() }));
post('/pipeline', async (c) => json(await createPipelineRecord(pipelineInputSchema.parse(await c.json())), { status: 201 }));
get('/pipeline/:id', async (c) => (await getPipelineRecord(id(c.params))) ?? (() => { throw notFound(); })());
patch('/pipeline/:id', async (c) => (await updatePipelineRecord(id(c.params), pipelinePatchSchema.parse(await c.json()))) ?? (() => { throw notFound(); })());
del('/pipeline/:id', async (c) => { if (!(await deletePipelineRecord(id(c.params)))) throw notFound(); return { ok: true }; });
post('/pipeline/:id/notes', async (c) => { await addPipelineNote(id(c.params), z.object({ note: z.string().min(1).max(5000) }).parse(await c.json()).note); return { ok: true }; });
void PIPELINE_STAGES;

// ───────────────────────── sources / automation / notifications ─────────────────────────

get('/sources', async () => describeSources());
patch('/sources/:key', async (c) => {
  try { return await updateSourceConfig(c.params.key, z.object({ enabled: z.boolean().optional(), config: z.record(z.string(), z.unknown()).optional(), intervalMinutes: z.number().int().min(15).optional() }).parse(await c.json())); }
  catch (e) { if (e instanceof Error && /Unknown source|restricted|Minimum interval/.test(e.message)) throw badRequest(e.message); throw e; }
});
post('/sources/:key/run', async (c) => {
  const conn = getConnector(c.params.key);
  if (!conn) throw notFound('Unknown source');
  if (conn.restriction) throw badRequest(`${conn.name} is restricted and cannot be run: ${conn.restriction.reason}`);
  const sched = await schedulerStatus();
  if (sched.worker.alive) { const qid = await enqueue('ingest', { sourceKey: conn.key, trigger: 'manual', force: true, noRetry: true }, { dedupeKey: `ingest:${conn.key}` }); return { queued: true, jobId: qid, note: qid ? 'Queued for the worker.' : 'Already queued or running.' }; }
  const r = await runIngestion(conn.key, { trigger: 'manual', force: true });
  return { queued: false, ...r };
});
get('/runs', async (c) => recentRuns(num(c.q.get('limit'), 30)));
get('/runs/:id/logs', async (c) => runLogs(id(c.params)));

get('/scheduler', async () => schedulerStatus());
post('/scheduler/:key/run', async (c) => { if (!(SCHEDULES as readonly string[]).includes(c.params.key)) throw notFound(); return { enqueued: await runSchedule(c.params.key as ScheduleKey) }; });
patch('/scheduler/:key', async (c) => { if (!(SCHEDULES as readonly string[]).includes(c.params.key)) throw notFound(); await setScheduleEnabled(c.params.key as ScheduleKey, z.object({ enabled: z.boolean() }).parse(await c.json()).enabled); return { ok: true }; });
post('/scheduler/drain', async () => runBudgeted(25_000, 'manual'));

get('/digest/preview', async () => { const content = await buildDigest(); return { content, rendered: renderDigest(content) }; });
post('/digest/send', async () => { const r = await generateAndSendDigest({ force: true }); return { skipped: r.skipped, notification: r.notification, count: r.content?.count ?? 0 }; });
get('/notifications', async () => listNotifications());
get('/notifications/inbox', async (c) => inbox({ unreadOnly: bool(c.q.get('unread')), limit: num(c.q.get('limit'), 30) }));
post('/notifications/read', async (c) => { const b = z.object({ ids: z.array(uuid).max(200).optional(), all: z.boolean().optional() }).parse(await c.json()); return { marked: await markRead(b.all ? 'all' : (b.ids ?? [])) }; });
post('/notifications/test', async () => {
  const s = await getSettings();
  const r = renderDigest({ generatedAt: new Date().toISOString(), windowStart: '', windowEnd: '', minScore: s.notifications.minScore, empty: true, count: 0, actions: [], sections: { newJobs: [], hiringSignals: [], proactive: [], fundingGrowth: [] } });
  return sendEmail({ to: s.notifications.emailTo, subject: 'GTM Radar — test email', html: r.html, text: r.text, kind: 'test' });
});

