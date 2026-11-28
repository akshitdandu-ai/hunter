import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from './setup';
import { claimNext, complete, enqueue, fail, queueStats, recoverStale } from '@/server/services/queue';
import { SCHEDULES, processOne, runBudgeted, schedulerStatus, tick, HANDLERS } from '@/server/services/scheduler';
import { buildDigest, generateAndSendDigest, inbox, markRead, notifyNewOpportunities, renderDigest, sendEmail } from '@/server/services/notification';
import { updateSettings, invalidateSettingsCache } from '@/server/services/settings';
import { createCompany } from '@/server/services/company';
import { recordSignal } from '@/server/services/signal';
import { runMaintenance, exportAll, purge } from '@/server/services/maintenance';
import { refreshCompany } from '@/server/services/opportunity';
import { upsertJob } from '@/server/services/job';
import { analyzeJob } from '@/server/services/job';
import { GOOD_DESC } from '../unit/helpers';

useTestDb();

describe('job queue', () => {
  it('claims jobs once, dedupes active keys, retries with exponential backoff, then dead-letters', async () => {
    const id = await enqueue('ingest', { sourceKey: 'x' }, { dedupeKey: 'k', maxAttempts: 2 });
    expect(id).not.toBeNull();
    expect(await enqueue('ingest', { sourceKey: 'x' }, { dedupeKey: 'k' })).toBeNull();
    const a = await claimNext('w1');
    expect(a?.id).toBe(id);
    expect(await claimNext('w2')).toBeNull(); // already running
    expect(await fail(a!, 'boom')).toBe('retry');
    const [row] = await db`select status, run_at, last_error from job_queue where id = ${id}`;
    expect(row.status).toBe('queued');
    expect(new Date(row.run_at).getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(await claimNext('w1')).toBeNull(); // backoff not elapsed
    await db`update job_queue set run_at = now() where id = ${id}`;
    const b = await claimNext('w1');
    expect(b!.attempts).toBe(2);
    expect(await fail(b!, 'boom again')).toBe('dead');
    expect((await queueStats()).dead).toHaveLength(1);
    // dedupe key is released once a job is no longer active
    expect(await enqueue('ingest', { sourceKey: 'x' }, { dedupeKey: 'k' })).not.toBeNull();
  });

  it('concurrent workers never claim the same job', async () => {
    for (let i = 0; i < 10; i++) await enqueue('recalc', { i });
    const claims = await Promise.all(Array.from({ length: 10 }, (_, i) => claimNext(`w${i}`)));
    const ids = claims.filter(Boolean).map((c) => c!.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(10);
  });

  it('recovers jobs stuck in running after a worker crash', async () => {
    const id = await enqueue('recalc', {});
    const j = await claimNext('dead-worker');
    await db`update job_queue set locked_at = now() - interval '1 hour' where id = ${j!.id}`;
    expect(await recoverStale(20)).toBe(1);
    expect((await db`select status from job_queue where id = ${id}`)[0].status).toBe('queued');
    void complete;
  });
});

describe('scheduler', () => {
  it('first tick enqueues initial collection (not the digest) and sets next runs; second tick is a no-op', async () => {
    const co = await createCompany({ name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' });
    void co;
    const t1 = await tick(new Date());
    expect(t1.enqueued.jobs).toBeGreaterThan(0);
    expect(t1.enqueued.digest).toBe(0);
    const rows = await db`select key, next_run_at from schedules`;
    expect(rows.map((r) => r.key).sort()).toEqual([...SCHEDULES].sort());
    expect(rows.every((r) => r.next_run_at)).toBe(true);
    const t2 = await tick(new Date());
    expect(Object.values(t2.enqueued).reduce((a, b) => a + b, 0)).toBe(0);
    const queued = await db`select payload from job_queue where queue = 'ingest'`;
    expect(queued.map((q) => q.payload.sourceKey)).toContain('greenhouse');
    expect(queued.map((q) => q.payload.sourceKey)).not.toContain('naukri'); // restricted sources are never scheduled
  });

  it('two schedulers racing fire a due slot only once', async () => {
    await tick(new Date());
    await db`update schedules set next_run_at = now() - interval '1 minute' where key = 'recalc'`;
    await db`delete from job_queue`;
    await Promise.all([tick(new Date()), tick(new Date()), tick(new Date())]);
    expect((await db`select count(*)::int as n from job_queue where queue = 'recalc'`)[0].n).toBe(1);
  });

  it('respects per-source minimum intervals and the enabled flag', async () => {
    await createCompany({ name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' });
    await db`update source_configs set last_run_at = now(), interval_minutes = 300 where source_key = 'greenhouse'`;
    await db`update source_configs set enabled = false where source_key = 'lever'`;
    await tick(new Date());
    const keys = (await db`select payload from job_queue where queue = 'ingest'`).map((q) => q.payload.sourceKey);
    expect(keys).not.toContain('greenhouse');
    expect(keys).not.toContain('lever');
    expect(keys).toContain('ashby');
  });

  it('a failing handler is retried by the queue and never crashes the loop', async () => {
    const orig = HANDLERS.maintenance;
    HANDLERS.maintenance = async () => { throw new Error('handler exploded'); };
    try {
      await enqueue('maintenance', {});
      const r = await processOne('t');
      expect(r).toMatchObject({ ok: false, error: 'handler exploded' });
      expect((await db`select status, attempts from job_queue`)[0]).toMatchObject({ status: 'queued', attempts: 1 });
    } finally { HANDLERS.maintenance = orig; }
  });

  it('runBudgeted drains the queue and reports status; worker is reported as NOT running without a heartbeat', async () => {
    await createCompany({ name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' });
    const st0 = await schedulerStatus();
    expect(st0.worker.alive).toBe(false);
    expect(st0.worker.note).toMatch(/NOT running/);
    const r = await runBudgeted(5000);
    expect(r.processed.length).toBeGreaterThan(0);
  });
});

async function addTracked(name: string, o: Record<string, unknown> = {}) {
  return (await createCompany({ name, website: `https://${name.toLowerCase().replace(/\W/g, '')}.test`, description: 'B2B SaaS analytics platform for D2C brands, marketing analytics.', stage: 'series_a', hq_city: 'Bengaluru', tracking_status: 'tracking', ...o } as never)).id;
}
async function addGoodJob(companyId: string, title: string, ext: string) {
  const r = await upsertJob({ kind: 'job', externalId: ext, title, description: GOOD_DESC, locationRaw: 'Bengaluru, India', isRemote: false, url: `https://jobs.test/${ext}`, postedAt: new Date(Date.now() - 3_600_000) }, companyId, 'greenhouse');
  await analyzeJob(r.id, { force: true });
  await refreshCompany(companyId);
  return r.id;
}

describe('digest', () => {
  it('contains only relevant, above-threshold items; ranks them; cites source and action; caps the size', async () => {
    const good = await addTracked('Good Co');
    await addGoodJob(good, 'Head of Growth', 'g1');
    const junior = await addTracked('Junior Co');
    await upsertJob({ kind: 'job', externalId: 'j1', title: 'Sales Executive', description: 'Cold calling. 0-2 years.', locationRaw: 'Mumbai', isRemote: false, url: 'https://jobs.test/j1', postedAt: new Date() }, junior, 'greenhouse');
    await refreshCompany(junior);
    const d = await buildDigest();
    expect(d.sections.newJobs.map((j) => j.company)).toEqual(['Good Co']);
    expect(d.actions[0]).toMatchObject({ company: 'Good Co', kind: 'job' });
    expect(d.actions[0].score).toBeGreaterThanOrEqual(70);
    expect(d.actions[0].source.url).toBe('https://jobs.test/g1');
    expect(d.actions[0].action).toBeTruthy();
    expect(JSON.stringify(d)).not.toContain('Junior Co');
    expect(d.empty).toBe(false);
  });

  it('never pads: with nothing relevant the digest is empty and is not sent', async () => {
    await addTracked('Quiet Co');
    const d = await buildDigest();
    expect(d.empty).toBe(true);
    expect(d.actions).toHaveLength(0);
    await updateSettings('notifications', { emailTo: 'me@example.com' });
    const r = await generateAndSendDigest({ now: new Date() });
    expect(r.skipped).toMatch(/not sent/);
    expect((await db`select count(*)::int as n from notifications`)[0].n).toBe(0);
    expect(renderDigest(d).text).toMatch(/Nothing cleared your bar/);
  });

  it('respects minimum score and alert types', async () => {
    const good = await addTracked('Good Co');
    await addGoodJob(good, 'Head of Growth', 'g1');
    await updateSettings('notifications', { minScore: 99 });
    expect((await buildDigest()).sections.newJobs).toHaveLength(0);
    await updateSettings('notifications', { minScore: 60, alertTypes: ['proactive'] });
    expect((await buildDigest()).sections.newJobs).toHaveLength(0);
    await updateSettings('notifications', { minScore: 60, alertTypes: ['jobs'] });
    expect((await buildDigest()).sections.newJobs).toHaveLength(1);
  });

  it('caps at maxItems and keeps the best item per company', async () => {
    for (let i = 0; i < 20; i++) { const id = await addTracked(`Cap Co ${String.fromCharCode(65 + i)}`); await addGoodJob(id, 'Head of Growth', `c${i}`); await addGoodJob(id, 'Growth Lead', `c${i}b`); }
    await updateSettings('notifications', { maxItems: 7 });
    const d = await buildDigest();
    expect(d.actions).toHaveLength(7);
    expect(new Set(d.actions.map((a) => a.companyId)).size).toBe(7);
    const scores = d.actions.map((a) => a.score!);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('excludes untracked / review-queue companies and dismissed or already-actioned jobs', async () => {
    const pending = await addTracked('Pending Co', { tracking_status: 'pending_review' });
    await upsertJob({ kind: 'job', externalId: 'p1', title: 'Head of Growth', description: GOOD_DESC, locationRaw: 'Bengaluru', isRemote: false, url: 'https://jobs.test/p1', postedAt: new Date() }, pending, 'greenhouse');
    const c = await addTracked('Actioned Co');
    const jid = await addGoodJob(c, 'Head of Growth', 'a1');
    await db`update jobs set user_status = 'applied' where id = ${jid}`;
    expect((await buildDigest()).count).toBe(0);
  });

  it('surfaces hiring + funding for one company once (as proactive), and a funding-only company in the funding list', async () => {
    const c = await addTracked('Signal Co');
    await recordSignal(c, { type: 'founder_hiring_intent', strength: 85, confidence: 0.8, summary: 'Founder says hiring a GTM lead', sourceUrl: 'https://li.test/p', occurredAt: new Date(), origin: 'heuristic' });
    await recordSignal(c, { type: 'funding_series_a', strength: 80, confidence: 0.8, summary: 'Raised Series A', sourceUrl: 'https://news.test/f', occurredAt: new Date(), origin: 'heuristic' });
    await refreshCompany(c);
    const f = await addTracked('Fund Co');
    await recordSignal(f, { type: 'funding_series_a', strength: 80, confidence: 0.8, summary: 'Raised Series A', sourceUrl: 'https://news.test/g', occurredAt: new Date(), origin: 'heuristic' });
    await refreshCompany(f);
    const d = await buildDigest();
    const inProactive = d.sections.proactive.some((p) => p.company === 'Signal Co');
    const inHiring = d.sections.hiringSignals.some((p) => p.company === 'Signal Co');
    expect(inProactive || inHiring).toBe(true);
    // not repeated under funding when already shown as a proactive opportunity
    if (inProactive) expect(d.sections.fundingGrowth.map((x) => x.company)).not.toContain('Signal Co');
    expect(d.sections.fundingGrowth.map((x) => x.company)).toContain('Fund Co');
    expect(d.sections.hiringSignals.map((x) => x.company)).not.toContain('Fund Co');
  });

  it('escapes HTML in rendered email', async () => {
    const out = renderDigest({ generatedAt: '', windowStart: '', windowEnd: '', minScore: 70, empty: false, count: 1, sections: { newJobs: [], hiringSignals: [], proactive: [], fundingGrowth: [] },
      actions: [{ kind: 'job', company: '<script>alert(1)</script>', companyId: 'x', title: 't', why: 'w', signal: 's', signalDate: null, score: 80, band: 'high', source: { label: 'l', url: 'https://x.test' }, action: 'a' }] });
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('&lt;script&gt;');
  });
});

describe('email delivery', () => {
  let server: http.Server | undefined;
  afterEach(() => { server?.close(); delete process.env.RESEND_API_KEY; delete process.env.RESEND_BASE_URL; invalidateSettingsCache(); });

  it('sends through Resend with the right request, and records the provider id', async () => {
    const seen: { auth?: string; body?: any }[] = [];
    server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { seen.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'em_123' })); }); });
    await new Promise<void>((r) => server!.listen(0, r));
    process.env.RESEND_API_KEY = 're_test'; process.env.RESEND_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const r = await sendEmail({ to: 'me@example.com', subject: 'Hi', html: '<b>x</b>', text: 'x', kind: 'test' });
    expect(r.status).toBe('sent');
    expect(seen[0].auth).toBe('Bearer re_test');
    expect(seen[0].body).toMatchObject({ to: ['me@example.com'], subject: 'Hi' });
    expect((await db`select status, provider, provider_id from notifications`)[0]).toMatchObject({ status: 'sent', provider: 'resend', provider_id: 'em_123' });
  });

  it('records provider failures and skips (without pretending) when unconfigured or no recipient', async () => {
    server = http.createServer((_q, res) => { res.writeHead(422, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: 'domain not verified' })); });
    await new Promise<void>((r) => server!.listen(0, r));
    process.env.RESEND_API_KEY = 're_test'; process.env.RESEND_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const f = await sendEmail({ to: 'me@example.com', subject: 's', html: 'h', text: 't', kind: 'test' });
    expect(f.status).toBe('failed');
    expect(f.error).toMatch(/domain not verified/);
    delete process.env.RESEND_API_KEY;
    expect((await sendEmail({ to: 'me@example.com', subject: 's', html: 'h', text: 't', kind: 'test' })).status).toBe('skipped');
    process.env.RESEND_API_KEY = 're_test';
    expect((await sendEmail({ to: '', subject: 's', html: 'h', text: 't', kind: 'test' })).status).toBe('skipped');
  });
});

describe('maintenance, export and deletion', () => {
  it('prunes old raw data and marks long-unseen open jobs stale', async () => {
    const c = await addTracked('Old Co');
    const j = await upsertJob({ kind: 'job', externalId: 'o1', title: 'Growth Lead', description: GOOD_DESC, locationRaw: 'Pune', isRemote: false, url: 'https://jobs.test/o1', postedAt: new Date() }, c, 'greenhouse');
    await db`update jobs set last_seen_at = now() - interval '12 days' where id = ${j.id}`;
    await db`insert into raw_records (source_key, external_id, payload, content_hash, fetched_at) values ('x', 'old', '{}', 'h', now() - interval '60 days')`;
    const r = await runMaintenance();
    expect(r.staleJobs).toBe(1);
    expect(r.rawPruned).toBe(1);
  });

  it('closes ingestion runs left "running" by a killed worker', async () => {
    await db`insert into ingestion_runs (source_key, status, started_at) values ('greenhouse', 'running', now() - interval '3 hours'), ('lever', 'running', now())`;
    const r = await runMaintenance();
    expect(r.interrupted).toBe(1);
    const rows = await db`select source_key, status, error_message from ingestion_runs order by source_key`;
    expect(rows[0]).toMatchObject({ source_key: 'greenhouse', status: 'failed' });
    expect(rows[0].error_message).toMatch(/interrupted/);
    expect(rows[1].status).toBe('running'); // a recent run is left alone
  });

  it('exports all user data as JSON and deletes on request while keeping settings', async () => {
    const c = await addTracked('Exp Co');
    await addGoodJob(c, 'Head of Growth', 'e1');
    await updateSettings('profile', { name: 'Test User' });
    const ex = await exportAll();
    expect(ex.tables.companies).toHaveLength(1);
    expect(ex.tables.jobs).toHaveLength(1);
    expect(ex.tables.opportunities).toHaveLength(1);
    expect(Object.keys(ex.tables)).not.toContain('raw_records');
    await purge('everything');
    expect((await db`select count(*)::int as n from companies`)[0].n).toBe(0);
    expect((await db`select count(*)::int as n from app_settings where key = 'profile'`)[0].n).toBe(1);
    expect((await db`select count(*)::int as n from categories`)[0].n).toBeGreaterThan(10);
  });
});


describe('instant alerts + in-app inbox', () => {
  let server: http.Server | undefined;
  afterEach(() => { server?.close(); delete process.env.RESEND_API_KEY; delete process.env.RESEND_BASE_URL; invalidateSettingsCache(); });

  it('alerts ONCE when a tracked opportunity reaches the alert score, with a link payload, and never duplicates', async () => {
    const c = await addTracked('Alert Co');
    await addGoodJob(c, 'Head of Growth', 'al1');
    const [o] = await db`select id, score from opportunities`;
    expect(o.score).toBeGreaterThanOrEqual(85);
    expect(await notifyNewOpportunities()).toMatchObject({ created: 1 });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 });
    const box = await inbox();
    expect(box.unread).toBe(1);
    expect(box.items[0].subject).toMatch(/Head of Growth at Alert Co/);
    expect(box.items[0].payload).toMatchObject({ opportunityId: o.id, kind: 'formal_job' });
    expect(await markRead([box.items[0].id])).toBe(1);
    expect((await inbox()).unread).toBe(0);
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 }); // reading does not re-arm it
  });

  it('respects the threshold, the enable switch, alert types, dismissal, and never alerts on old backlog', async () => {
    const c = await addTracked('Alert Co');
    const jid = await addGoodJob(c, 'Head of Growth', 'al2');
    await updateSettings('notifications', { instantMinScore: 100 });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 });
    await updateSettings('notifications', { instantMinScore: 85, instantAlerts: false });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 });
    await updateSettings('notifications', { instantAlerts: true, alertTypes: ['proactive'] });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 }); // formal jobs excluded by alert types
    await updateSettings('notifications', { alertTypes: ['jobs'] });
    await db`update jobs set first_seen_at = now() - interval '30 days' where id = ${jid}`;
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 }); // backlog guard
    await db`update jobs set first_seen_at = now() where id = ${jid}`;
    await db`update opportunities set status = 'dismissed'`;
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 }); // dismissed
    await db`update opportunities set status = 'new'`;
    expect(await notifyNewOpportunities()).toMatchObject({ created: 1 });
  });

  it('does not alert for companies that are not actively tracked', async () => {
    const c = await addTracked('Queued Co', { tracking_status: 'watchlist' });
    await addGoodJob(c, 'Head of Growth', 'al3');
    await db`update companies set tracking_status = 'archived' where id = ${c}`;
    expect(await notifyNewOpportunities()).toMatchObject({ created: 0 });
  });

  it('optionally emails each alert through the provider (off by default)', async () => {
    const seen: any[] = [];
    server = http.createServer((req, res) => { let b = ''; req.on('data', (x) => (b += x)); req.on('end', () => { seen.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"em_1"}'); }); });
    await new Promise<void>((r) => server!.listen(0, r));
    process.env.RESEND_API_KEY = 're_test'; process.env.RESEND_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const c = await addTracked('Mail Co');
    await addGoodJob(c, 'Head of Growth', 'al4');
    await updateSettings('notifications', { emailTo: 'me@example.com', instantEmail: false });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 1, emailed: 0 });
    expect(seen).toHaveLength(0);
    const c2 = await addTracked('Mail Co Two');
    await addGoodJob(c2, 'Head of Growth', 'al5');
    await updateSettings('notifications', { emailTo: 'me@example.com', instantEmail: true });
    expect(await notifyNewOpportunities()).toMatchObject({ created: 1, emailed: 1 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ to: ['me@example.com'] });
    expect(seen[0].subject).toMatch(/GTM Radar alert/);
  });
});
