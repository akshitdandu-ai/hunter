import { describe, expect, it } from 'vitest';
import { db, fakeHttp, useTestDb, type Route } from './setup';
import { createCompany, importCompaniesCsv } from '@/server/services/company';
import { captureManually, runIngestion, runSource } from '@/server/ingestion/pipeline';
import { listReviewQueue, decideCompany } from '@/server/services/discovery';
import { refreshCompany } from '@/server/services/opportunity';
import { describeSources, updateSourceConfig } from '@/server/services/source-registry';
import { GOOD_DESC } from '../unit/helpers';

useTestDb();

const ghJob = (id: number, title: string, desc = GOOD_DESC, loc = 'Bengaluru, India') => ({ id, title, updated_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`, location: { name: loc }, content: desc });

async function acme(extra: Record<string, unknown> = {}) {
  const { id } = await createCompany({ name: 'Acme Analytics', website: 'https://acme.test', careers_url: 'https://boards.greenhouse.io/acme', description: 'B2B SaaS analytics platform for D2C brands and quick commerce, marketing analytics.', stage: 'series_a', hq_city: 'Bengaluru', tracking_status: 'tracking', ...extra } as never);
  return id;
}

const gh = (jobs: unknown[]): Route => (u) => (u.includes('/boards/acme/jobs') ? { body: { jobs } } : undefined);

describe('job ingestion', () => {
  it('ingests, classifies, scores and filters junior roles; preserves source URL and description', async () => {
    const id = await acme();
    const http = await fakeHttp(gh([ghJob(1, 'Head of Growth'), ghJob(2, 'Business Development Executive', 'Cold calling daily. Fresher welcome. 0-2 years.')]));
    const r = await runIngestion('greenhouse', { http, force: true });
    expect(r.status).toBe('success');
    expect(r.inserted).toBe(2);
    const jobs = await db`select * from jobs where company_id = ${id} order by title`;
    const head = jobs.find((j) => j.title === 'Head of Growth')!;
    const bde = jobs.find((j) => j.title.startsWith('Business Development'))!;
    expect(head.url).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(head.description).toContain('go-to-market');
    expect(head.excluded).toBe(false);
    expect(head.role_tier).toBe(1);
    expect(head.score).toBeGreaterThanOrEqual(75);
    expect(head.score_breakdown.components).toHaveLength(5);
    expect(bde.excluded).toBe(true);
    expect(bde.score).toBeLessThanOrEqual(40);
    const opps = await db`select * from opportunities where company_id = ${id}`;
    expect(opps).toHaveLength(1);
    expect(opps[0]).toMatchObject({ kind: 'formal_job', evidence_level: 'confirmed_open_role', job_id: head.id });
    const hist = await db`select * from opportunity_scores where opportunity_id = ${opps[0].id}`;
    expect(hist).toHaveLength(1);
    const sig = await db`select * from signals where company_id = ${id} and signal_type = 'open_gtm_role'`;
    expect(sig).toHaveLength(1);
    expect(sig[0].job_id).toBe(head.id);
  });

  it('is idempotent: a second identical run inserts nothing new', async () => {
    await acme();
    const http = await fakeHttp(gh([ghJob(1, 'Head of Growth')]));
    await runIngestion('greenhouse', { http, force: true });
    const r2 = await runIngestion('greenhouse', { http, force: true });
    expect(r2.inserted).toBe(0);
    expect(r2.updated).toBe(1);
    expect((await db`select count(*)::int as n from jobs`)[0].n).toBe(1);
    expect((await db`select count(*)::int as n from opportunities`)[0].n).toBe(1);
  });

  it('detects cross-board duplicates, keeps all links, and scores only the primary', async () => {
    const id = await acme();
    await db`insert into company_sources (company_id, source_key, identifier) values (${id}, 'lever', 'acme')`;
    const route: Route = (u) => u.includes('/boards/acme/jobs') ? { body: { jobs: [ghJob(1, 'Head of Growth')] } }
      : u.includes('/postings/acme') ? { body: [{ id: 'L1', text: 'Head of Growth', hostedUrl: 'https://jobs.lever.co/acme/L1', createdAt: Date.now() - 86_400_000, descriptionPlain: GOOD_DESC, categories: { location: 'Bengaluru' } }] } : undefined;
    const http = await fakeHttp(route);
    await runIngestion('greenhouse', { http, force: true });
    const r = await runIngestion('lever', { http, force: true });
    expect(r.duplicates).toBe(1);
    const jobs = await db`select * from jobs order by first_seen_at`;
    expect(jobs).toHaveLength(2);
    expect(jobs[1].duplicate_of).toBe(jobs[0].id);
    const sightings = await db`select source_key, url from job_sightings where job_id = ${jobs[0].id} order by source_key`;
    expect(sightings.map((s) => s.source_key)).toEqual(['greenhouse', 'lever']);
    expect(sightings.map((s) => s.url)).toContain('https://jobs.lever.co/acme/L1');
    expect((await db`select count(*)::int as n from opportunities`)[0].n).toBe(1);
  });

  it('same title in different cities is NOT a duplicate', async () => {
    await acme();
    const http = await fakeHttp(gh([ghJob(1, 'Growth Lead', GOOD_DESC, 'Bengaluru, India'), ghJob(2, 'Growth Lead', GOOD_DESC, 'Mumbai, India')]));
    const r = await runIngestion('greenhouse', { http, force: true });
    expect(r.duplicates).toBe(0);
    expect(r.inserted).toBe(2);
  });

  it('closes vanished listings, but not when a board suddenly returns nothing (API glitch guard)', async () => {
    const id = await acme();
    const five = [1, 2, 3, 4, 5].map((n) => ghJob(n, `Growth Lead ${n}`));
    await runIngestion('greenhouse', { http: await fakeHttp(gh(five)), force: true });
    await runIngestion('greenhouse', { http: await fakeHttp(gh(five.slice(0, 4))), force: true });
    let jobs = await db`select title, status from jobs where company_id = ${id}`;
    expect(jobs.filter((j) => j.status === 'closed').map((j) => j.title)).toEqual(['Growth Lead 5']);
    await runIngestion('greenhouse', { http: await fakeHttp(gh([])), force: true });
    jobs = await db`select title, status from jobs where company_id = ${id}`;
    expect(jobs.filter((j) => j.status === 'open')).toHaveLength(4);
    // closed jobs no longer count on the radar
    const closed = await db`select o.score from opportunities o join jobs j on j.id = o.job_id where j.status = 'closed'`;
    expect(closed.every((c) => c.score === 0)).toBe(true);
  });

  it('a failing board is isolated: other companies still ingest, error is recorded per target', async () => {
    const a = await acme();
    const { id: b } = await createCompany({ name: 'Broken Co', careers_url: 'https://boards.greenhouse.io/broken', tracking_status: 'tracking' });
    const route: Route = (u) => u.includes('/boards/acme/jobs') ? { body: { jobs: [ghJob(1, 'Head of Growth')] } } : u.includes('/boards/broken/jobs') ? { status: 500, text: 'boom' } : undefined;
    const r = await runIngestion('greenhouse', { http: await fakeHttp(route), force: true });
    expect(r.status).toBe('partial');
    expect(r.inserted).toBe(1);
    const srcs = await db`select company_id, last_status, last_error from company_sources where source_key = 'greenhouse'`;
    expect(srcs.find((s) => s.company_id === a)!.last_status).toBe('ok');
    expect(srcs.find((s) => s.company_id === b)!.last_status).toBe('failed');
  });

  it('does not monitor companies that are only in the review queue', async () => {
    await createCompany({ name: 'Queued Co', careers_url: 'https://boards.greenhouse.io/queued', tracking_status: 'pending_review', data_origin: 'discovered' });
    const calls: string[] = [];
    const r = await runSource('greenhouse', { http: await fakeHttp(() => ({ body: { jobs: [] } }), calls), force: true });
    expect(r.status).toBe('skipped');
    expect(calls).toHaveLength(0);
  });
});

describe('source health, restrictions and circuit breaker', () => {
  it('restricted sources never run and cannot be enabled', async () => {
    const r = await runSource('naukri', { force: true });
    expect(r.status).toBe('skipped');
    expect(r.message).toMatch(/restricted/);
    await expect(updateSourceConfig('wellfound', { enabled: true })).rejects.toThrow(/restricted/);
  });

  it('LinkedIn search reports "configured but not connected" without credentials and does not run', async () => {
    delete process.env.BRAVE_SEARCH_API_KEY;
    await acme();
    const r = await runSource('linkedin_search', { force: true });
    expect(r.status).toBe('skipped');
    const s = (await describeSources()).find((x) => x.key === 'linkedin_search')!;
    expect(s.status).toBe('not_connected');
    expect(s.missingEnv).toEqual(['BRAVE_SEARCH_API_KEY']);
  });

  it('repeated failures open the circuit (exponential backoff), mark the source unavailable, and recover on success', async () => {
    await acme();
    const bad = await fakeHttp(() => ({ status: 500, text: 'down' }));
    for (let i = 0; i < 3; i++) { await runSource('greenhouse', { http: bad, force: true }); }
    const [cfg] = await db`select * from source_configs where source_key = 'greenhouse'`;
    expect(cfg.consecutive_failures).toBe(3);
    expect(new Date(cfg.next_allowed_at).getTime()).toBeGreaterThan(Date.now());
    const skipped = await runSource('greenhouse', { http: bad });
    expect(skipped.status).toBe('skipped');
    expect(skipped.message).toMatch(/circuit open/);
    expect((await describeSources()).find((s) => s.key === 'greenhouse')!.status).toBe('unavailable');
    const ok = await runSource('greenhouse', { http: await fakeHttp(gh([ghJob(1, 'Head of Growth')])), force: true });
    expect(ok.status).toBe('success');
    const [after] = await db`select * from source_configs where source_key = 'greenhouse'`;
    expect(after.consecutive_failures).toBe(0);
    expect(after.next_allowed_at).toBeNull();
    expect((await describeSources()).find((s) => s.key === 'greenhouse')!.status).toBe('active');
  });

  it('records run stats and logs', async () => {
    await acme();
    const r = await runSource('greenhouse', { http: await fakeHttp(gh([ghJob(1, 'Head of Growth'), { id: 9, title: '', absolute_url: 'not a url' }])), force: true });
    expect(r.invalid).toBe(1);
    const [run] = await db`select * from ingestion_runs where id = ${r.runId}`;
    expect(run).toMatchObject({ status: 'partial', fetched: 2, inserted: 1, invalid: 1 });
    expect((await db`select count(*)::int as n from ingestion_logs where run_id = ${r.runId}`)[0].n).toBeGreaterThan(0);
  });
});

const rss = (items: { title: string; link: string; date?: string; desc?: string }[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><guid>${i.link}</guid><pubDate>${new Date(i.date ?? Date.now() - 86_400_000).toUTCString()}</pubDate><description>${i.desc ?? ''}</description></item>`).join('')}</channel></rss>`;

describe('news → activities → signals → discovery', () => {
  it('turns funding news into a signal, a funding row and an updated stage, linked to the source URL', async () => {
    const id = await acme({ stage: 'seed' });
    const feeds = [{ url: 'https://news.test/feed', label: 'T', type: 'funding' }];
    await updateSourceConfig('funding_rss', { config: { feeds, maxAgeDays: 30 } });
    const route: Route = (u) => u === 'https://news.test/feed' ? { text: rss([{ title: 'Acme Analytics raises $8 million in Series A led by Elevation Capital', link: 'https://news.test/acme-series-a', desc: 'Bengaluru-based Acme Analytics raised the round.' }]) } : undefined;
    const r = await runIngestion('funding_rss', { http: await fakeHttp(route), force: true });
    expect(r.inserted).toBe(1);
    const [a] = await db`select * from activities where company_id = ${id}`;
    expect(a).toMatchObject({ url: 'https://news.test/acme-series-a', category: 'funding', analysis_status: 'done', source_type: 'funding' });
    expect(a.ai_summary).toBeTruthy();
    const sigs = await db`select * from signals where company_id = ${id}`;
    expect(sigs.map((s) => s.signal_type)).toContain('funding_series_a');
    expect(sigs[0].activity_id).toBe(a.id);
    const [f] = await db`select * from company_funding where company_id = ${id}`;
    expect(f).toMatchObject({ round: 'series_a', lead_investor: 'Elevation Capital', source_url: 'https://news.test/acme-series-a' });
    expect(Number(f.amount_usd)).toBe(8_000_000);
    expect((await db`select stage from companies where id = ${id}`)[0].stage).toBe('series_a');
  });

  it('collapses syndicated duplicates into one feed item with all source links, and one signal', async () => {
    const id = await acme();
    await updateSourceConfig('funding_rss', { config: { feeds: [{ url: 'https://a.test/feed', type: 'funding' }, { url: 'https://b.test/feed', type: 'funding' }], maxAgeDays: 30 } });
    const route: Route = (u) => u === 'https://a.test/feed' ? { text: rss([{ title: 'Acme Analytics raises $8M in Series A', link: 'https://a.test/story?utm_source=x' }]) }
      : u === 'https://b.test/feed' ? { text: rss([{ title: 'Series A: Acme Analytics raises $8M', link: 'https://b.test/other-url' }]) } : undefined;
    const r = await runIngestion('funding_rss', { http: await fakeHttp(route), force: true });
    expect(r.inserted).toBe(1);
    expect(r.duplicates).toBe(1);
    const primaries = await db`select id from activities where duplicate_of is null`;
    expect(primaries).toHaveLength(1);
    const sightings = await db`select url from activity_sightings where activity_id = ${primaries[0].id}`;
    expect(sightings.map((s) => s.url).sort()).toEqual(['https://a.test/story?utm_source=x', 'https://b.test/other-url']);
    expect((await db`select count(*)::int as n from signals where company_id = ${id} and signal_type = 'funding_series_a'`)[0].n).toBe(1);
  });

  it('sends funding news about an unknown Indian company to the REVIEW QUEUE, never straight to tracking', async () => {
    await updateSourceConfig('funding_rss', { config: { feeds: [{ url: 'https://news.test/feed', type: 'funding' }], maxAgeDays: 30 } });
    const route: Route = (u) => u === 'https://news.test/feed' ? { text: rss([{ title: 'Zentro Labs raises $5 million in Series A led by Accel', link: 'https://news.test/zentro', desc: 'The Gurugram-based B2B SaaS startup builds marketing analytics for D2C brands.' }]) } : undefined;
    await runIngestion('funding_rss', { http: await fakeHttp(route), force: true });
    const queue = await listReviewQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ name: 'Zentro Labs', tracking_status: 'pending_review', data_origin: 'discovered' });
    expect(queue[0].funding[0]).toMatchObject({ round: 'series_a', verified: true });
    expect(queue[0].fit_score).not.toBeNull();
    expect(queue[0].recommended_tracking).toBeTruthy();
    expect(queue[0].discovery_reason).toBeTruthy();
    // not monitored, no opportunities
    expect((await db`select count(*)::int as n from opportunities`)[0].n).toBe(0);
  });

  it('never resurfaces a rejected company, and approving moves it to tracking', async () => {
    await updateSourceConfig('funding_rss', { config: { feeds: [{ url: 'https://news.test/feed', type: 'funding' }], maxAgeDays: 30 } });
    const mk = (n: number) => ({ text: rss([{ title: 'Zentro Labs raises $5 million in Series A led by Accel', link: `https://news.test/zentro-${n}`, desc: 'The Gurugram-based startup builds B2B SaaS.' }]) });
    let n = 0;
    const route: Route = (u) => (u === 'https://news.test/feed' ? mk(++n) : undefined);
    await runIngestion('funding_rss', { http: await fakeHttp(route), force: true });
    const [q] = await listReviewQueue();
    await decideCompany(q.id, 'reject');
    await runIngestion('funding_rss', { http: await fakeHttp(route), force: true });
    expect(await listReviewQueue()).toHaveLength(0);
    expect((await db`select tracking_status from companies where id = ${q.id}`)[0].tracking_status).toBe('rejected');
    expect((await db`select count(*)::int as n from companies`)[0].n).toBe(1);
  });

  it('approving is instant: website enrichment is queued (not awaited) and scores refresh immediately', async () => {
    const { id } = await createCompany({ name: 'Queued Co', website: 'https://queued.example', description: 'B2B SaaS analytics for D2C brands', tracking_status: 'pending_review', data_origin: 'discovered' });
    const t0 = Date.now();
    const r = await decideCompany(id, 'approve');
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r?.status).toBe('tracking');
    const jobs = await db`select queue, payload from job_queue where status = 'queued'`;
    expect(jobs).toEqual([{ queue: 'enrich', payload: { companyId: id } }]);
    expect((await db`select fit_score from companies where id = ${id}`)[0].fit_score).not.toBeNull();
    // the queued job runs without throwing even when the site cannot be fetched (network is blocked in tests) and reports why
    const { processOne } = await import('@/server/services/scheduler');
    const out = await processOne('t');
    expect(out).toMatchObject({ queue: 'enrich', ok: true });
  });

  it('ignores generic news that is about nobody we track (no noise rows in the feed)', async () => {
    await updateSourceConfig('news_rss', { config: { feeds: [{ url: 'https://news.test/feed' }], maxAgeDays: 30 } });
    const route: Route = (u) => (u === 'https://news.test/feed' ? { text: rss([{ title: 'Ten tips for better meetings', link: 'https://news.test/tips' }]) } : undefined);
    await runIngestion('news_rss', { http: await fakeHttp(route), force: true });
    const { listActivities } = await import('@/server/services/activity');
    expect((await listActivities({})).rows).toHaveLength(0);
    expect((await db`select count(*)::int as n from signals`)[0].n).toBe(0);
  });
});

describe('proactive opportunities', () => {
  async function seedSignals(id: string, items: { title: string; link: string; days?: number; desc?: string }[]) {
    await updateSourceConfig('news_rss', { config: { feeds: [{ url: 'https://news.test/feed' }], maxAgeDays: 60 } });
    const route: Route = (u) => u === 'https://news.test/feed' ? { text: rss(items.map((i) => ({ title: i.title, link: i.link, date: new Date(Date.now() - (i.days ?? 3) * 86_400_000).toUTCString(), desc: i.desc }))) } : undefined;
    await runIngestion('news_rss', { http: await fakeHttp(route), force: true });
    await refreshCompany(id);
  }

  it('surfaces a proactive opportunity from converging signals and does not claim a role is open', async () => {
    const id = await acme({ careers_url: null });
    await seedSignals(id, [
      { title: 'Acme Analytics raises $8 million in Series A led by Elevation Capital', link: 'https://news.test/1', days: 12, desc: 'Bengaluru-based B2B SaaS.' },
      { title: 'Acme Analytics expands into the Middle East and launches a new AI platform', link: 'https://news.test/2', days: 4 },
    ]);
    const [o] = await db`select * from opportunities where company_id = ${id}`;
    expect(o).toBeTruthy();
    expect(o.kind).toBe('proactive');
    expect(o.job_id).toBeNull();
    expect(o.evidence_level).toBe('strong_inferred');
    expect(o.score).toBeGreaterThanOrEqual(55);
    expect(o.why_interesting).toMatch(/no evidence of an open role|inference/i);
    expect(o.why_interesting).not.toMatch(/is hiring|has an open role/i);
    const linked = await db`select s.signal_type, s.source_url from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = ${o.id}`;
    expect(linked.map((l) => l.signal_type)).toEqual(expect.arrayContaining(['funding_series_a', 'market_expansion']));
    expect(linked.every((l) => l.source_url?.startsWith('https://news.test/'))).toBe(true);
  });

  it('explicit hiring intent is classified separately from inference', async () => {
    const id = await acme({ careers_url: null });
    await seedSignals(id, [{ title: 'Acme Analytics is hiring a Head of Growth to build its commercial team', link: 'https://news.test/3', days: 2 }]);
    const [o] = await db`select * from opportunities where company_id = ${id}`;
    expect(o.evidence_level).toBe('explicit_hiring_intent');
  });

  it('a single weak signal does not manufacture an opportunity', async () => {
    const id = await acme({ careers_url: null });
    await seedSignals(id, [{ title: 'Acme Analytics partners with a retail chain', link: 'https://news.test/4', days: 30 }]);
    expect((await db`select count(*)::int as n from opportunities where company_id = ${id}`)[0].n).toBe(0);
  });

  it('negative news lowers stability and the score but does not delete the company', async () => {
    const id = await acme({ careers_url: null });
    await seedSignals(id, [
      { title: 'Acme Analytics is hiring a Head of Growth to build its commercial team', link: 'https://news.test/5', days: 2 },
    ]);
    const [before] = await db`select score from opportunities where company_id = ${id}`;
    const [coBefore] = await db`select stability_score from companies where id = ${id}`;
    await seedSignals(id, [
      { title: 'Acme Analytics is hiring a Head of Growth to build its commercial team', link: 'https://news.test/5', days: 2 },
      { title: 'Acme Analytics lays off 20% of staff in restructuring', link: 'https://news.test/6', days: 5 },
    ]);
    const [after] = await db`select score from opportunities where company_id = ${id}`;
    const [coAfter] = await db`select stability_score, stability_assessment, tracking_status from companies where id = ${id}`;
    expect(after.score).toBeLessThan(before.score);
    expect(coAfter.stability_score).toBeLessThan(coBefore.stability_score);
    expect(coAfter.stability_assessment).toMatch(/Layoffs/);
    expect(coAfter.tracking_status).toBe('tracking');
  });

  it('a relevant open role replaces the proactive opportunity for that company', async () => {
    const id = await acme();
    await seedSignals(id, [{ title: 'Acme Analytics raises $8 million in Series A', link: 'https://news.test/7', days: 3 }, { title: 'Acme Analytics expands into the UAE', link: 'https://news.test/8', days: 2 }]);
    await runIngestion('greenhouse', { http: await fakeHttp(gh([ghJob(1, 'Head of Growth')])), force: true });
    const opps = await db`select kind from opportunities where company_id = ${id}`;
    expect(opps.map((o) => o.kind)).toEqual(['formal_job']);
  });
});

describe('manual LinkedIn capture', () => {
  it('captures a founder post, extracts hiring intent with provenance, and dedupes a re-paste', async () => {
    const id = await acme({ careers_url: null });
    const input = { url: 'https://www.linkedin.com/posts/jane-founder_hiring-123?utm_source=share', text: "We're hiring our first GTM lead at Acme Analytics. Own go-to-market end to end. DM me.", author: 'Jane Founder', isLeader: true, companyId: id };
    const r = await captureManually(input);
    expect(r.inserted).toBe(true);
    const [a] = await db`select * from activities where id = ${r.activityId}`;
    expect(a).toMatchObject({ source_key: 'linkedin_manual', source_type: 'founder_post', url: input.url, author: 'Jane Founder', company_id: id });
    const sigs = await db`select * from signals where activity_id = ${a.id}`;
    expect(sigs.length).toBeGreaterThan(0);
    expect(sigs.every((s) => s.evidence_quote && input.text.toLowerCase().includes(s.evidence_quote.toLowerCase().slice(0, 12)))).toBe(true);
    const again = await captureManually({ ...input, url: 'https://linkedin.com/posts/jane-founder_hiring-123' });
    expect(again.duplicate || !again.inserted).toBe(true);
    expect((await db`select count(*)::int as n from activities where duplicate_of is null`)[0].n).toBe(1);
  });
});

describe('company deduplication and CSV import', () => {
  it('dedupes by domain, normalised name, and fuzzy name', async () => {
    const a = await createCompany({ name: 'Dcluttr Technologies Pvt Ltd', website: 'https://www.dcluttr.ai' });
    expect(a.created).toBe(true);
    expect(await createCompany({ name: 'Something Else', website: 'dcluttr.ai/about' })).toMatchObject({ id: a.id, created: false, matchedBy: 'domain' });
    expect(await createCompany({ name: 'Dcluttr' })).toMatchObject({ id: a.id, created: false, matchedBy: 'name' });
    const z = await createCompany({ name: 'Zentrolabs Analytics' });
    expect(await createCompany({ name: 'Zentrolabs Analytic' })).toMatchObject({ id: z.id, created: false, matchedBy: 'fuzzy' });
    // similar-looking but different short names must NOT be merged
    expect((await createCompany({ name: 'Dcluster' })).created).toBe(true);
    expect((await createCompany({ name: 'Zentrolabs Retail' })).created).toBe(true);
  });

  it('imports CSV with quoted fields, maps industries/lists, and reports duplicates and bad rows', async () => {
    const csv = `Company,Website,City,Stage,Industry,List,Notes\n"Acme, Inc",https://acme.io,Bengaluru,Series A,MarTech;B2B SaaS,Priority targets,"likes ""GTM"""\nZed Labs,zed.ai,Mumbai,seed,AdTech,New list,\nAcme Inc,https://acme.io,,,,,\n,https://noname.io,Pune,,,,\n\n`;
    const rep = await importCompaniesCsv(csv);
    expect(rep.created).toBe(2);
    expect(rep.skippedDuplicates).toBe(1);
    expect(rep.errors).toHaveLength(1);
    const [c] = await db`select * from companies where name = 'Acme, Inc'`;
    expect(c).toMatchObject({ stage: 'series_a', hq_city: 'Bengaluru', notes: 'likes "GTM"', data_origin: 'import' });
    expect((await db`select count(*)::int as n from company_category_links where company_id = ${c.id}`)[0].n).toBe(2);
    expect((await db`select count(*)::int as n from company_list_members where company_id = ${c.id}`)[0].n).toBe(1);
    expect((await db`select count(*)::int as n from company_lists where name = 'New list'`)[0].n).toBe(1);
  });
});
