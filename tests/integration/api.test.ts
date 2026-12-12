import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from './setup';
import '@/server/api/routes';
import { dispatch } from '@/server/api/router';
import { resetThrottle, signSession } from '@/server/auth';
import { seedDemo } from '@/server/demo';

useTestDb();

let cookie = '';
beforeEach(async () => {
  process.env.SESSION_SECRET = 's'.repeat(40); process.env.APP_PASSWORD = 'pw-for-tests'; process.env.CRON_SECRET = 'cron-secret'; delete process.env.AUTH_DISABLED;
  resetThrottle();
  cookie = `gtmr_session=${await signSession()}`;
});

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, authed = true) =>
  dispatch(new Request(`http://app.test/api${path}`, { method, headers: { host: 'app.test', ...(authed ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
const j = async (r: Response) => r.json() as Promise<any>;

describe('authentication & access control', () => {
  it('every protected endpoint returns 401 without a session', async () => {
    for (const [m, p] of [['GET', '/radar'], ['GET', '/companies'], ['GET', '/jobs'], ['GET', '/activities'], ['GET', '/contacts'], ['GET', '/export'], ['GET', '/settings'], ['GET', '/sources'], ['POST', '/companies'], ['DELETE', '/demo'], ['POST', '/purge'], ['GET', '/search?q=abc']] as const) {
      const r = await call(m, p, m === 'GET' ? undefined : {}, {}, false);
      expect(r.status, `${m} ${p}`).toBe(401);
    }
  });
  it('rejects forged, tampered or expired cookies', async () => {
    expect((await call('GET', '/radar', undefined, { cookie: 'gtmr_session=abc.def' }, false)).status).toBe(401);
    const [p, s] = cookie.split('=')[1].split('.');
    expect((await call('GET', '/radar', undefined, { cookie: `gtmr_session=${p}.${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}` }, false)).status).toBe(401);
    expect((await call('GET', '/radar', undefined, { cookie: `gtmr_session=${await signSession(Date.now() - 30 * 86_400_000)}` }, false)).status).toBe(401);
  });
  it('login: wrong password 401, right password sets an HttpOnly SameSite cookie that then works', async () => {
    expect((await call('POST', '/auth/login', { password: 'nope' }, {}, false)).status).toBe(401);
    const ok = await call('POST', '/auth/login', { password: 'pw-for-tests' }, {}, false);
    expect(ok.status).toBe(200);
    const sc = ok.headers.get('set-cookie')!;
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/SameSite=Lax/);
    const token = /gtmr_session=([^;]+)/.exec(sc)![1];
    expect((await call('GET', '/radar', undefined, { cookie: `gtmr_session=${token}` }, false)).status).toBe(200);
    expect((await call('POST', '/auth/logout', {}, {}, false)).headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });
  it('login is throttled after repeated failures', async () => {
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await call('POST', '/auth/login', { password: 'bad' }, { 'x-forwarded-for': '9.9.9.9' }, false)).status;
    expect(last).toBe(429);
    expect((await call('POST', '/auth/login', { password: 'pw-for-tests' }, { 'x-forwarded-for': '9.9.9.9' }, false)).status).toBe(429);
  });
  it('fails closed (503) when authentication is not configured', async () => {
    process.env.APP_PASSWORD = '';
    expect((await call('GET', '/radar')).status).toBe(503);
    expect((await call('POST', '/auth/login', { password: 'x' }, {}, false)).status).toBe(503);
  });
  it('blocks cross-origin mutations', async () => {
    const r = await call('POST', '/companies', { name: 'X' }, { origin: 'https://evil.test' });
    expect(r.status).toBe(403);
    expect((await db`select count(*)::int as n from companies`)[0].n).toBe(0);
  });
  it('cron endpoint needs the shared secret and never the session', async () => {
    expect((await call('POST', '/cron/tick', {}, {}, false)).status).toBe(401);
    expect((await call('POST', '/cron/tick', {}, { authorization: 'Bearer wrong' }, false)).status).toBe(401);
    const r = await call('POST', '/cron/tick?budgetMs=1000', {}, { authorization: 'Bearer cron-secret' }, false);
    expect(r.status).toBe(200);
    process.env.CRON_SECRET = '';
    expect((await call('POST', '/cron/tick', {}, { authorization: 'Bearer ' }, false)).status).toBe(401);
  });
  it('cron tick supports Vercel Cron (GET + Bearer secret), records a cron heartbeat, and the UI reports the scheduler as running', async () => {
    expect((await call('GET', '/cron/tick', undefined, {}, false)).status).toBe(401);
    expect((await call('GET', '/cron/tick', undefined, { authorization: 'Bearer nope' }, false)).status).toBe(401);
    const r = await call('GET', '/cron/tick?every=15&budgetMs=1000', undefined, { authorization: 'Bearer cron-secret' }, false);
    expect(r.status).toBe(200);
    const st = await j(await call('GET', '/scheduler'));
    expect(st.worker).toMatchObject({ alive: true, mode: 'cron', everyMinutes: 15 });
    expect(st.worker.note).toMatch(/cron ticks/);
  });
  it('a cron heartbeat stays "alive" for ~2.5 intervals and then is reported as NOT running', async () => {
    const beat = (agoMin: number) => db`insert into app_settings (key, value) values ('worker_heartbeat', ${db.json({ at: new Date(Date.now() - agoMin * 60_000).toISOString(), mode: 'cron', expectedEveryMs: 15 * 60_000 } as never)}) on conflict (key) do update set value = excluded.value`;
    await beat(20);
    expect((await j(await call('GET', '/scheduler'))).worker.alive).toBe(true);   // 20 min < 37.5 min window
    await beat(60);
    const st = await j(await call('GET', '/scheduler'));
    expect(st.worker.alive).toBe(false);
    expect(st.worker.note).toMatch(/NOT running/);
  });
  it('health is public and reports the database', async () => {
    const r = await call('GET', '/health', undefined, {}, false);
    expect(r.status).toBe(200);
    expect(await j(r)).toMatchObject({ ok: true, db: true });
  });
});

describe('validation and errors', () => {
  it('returns 400 with field issues for bad input, 404 for unknown ids, 405 for wrong methods', async () => {
    const bad = await call('POST', '/companies', { name: '' });
    expect(bad.status).toBe(400);
    expect((await j(bad)).issues[0].path).toBe('name');
    expect((await call('GET', '/companies/not-a-uuid')).status).toBe(404);
    expect((await call('GET', '/companies/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await call('PUT', '/radar', {})).status).toBe(405);
    expect((await call('GET', '/nope')).status).toBe(404);
    expect((await call('POST', '/companies', '{not json')).status).toBe(400);
  });
  it('rejects invalid settings and unknown settings sections', async () => {
    expect((await call('PUT', '/settings/scoring', { weights: { role: 500 } })).status).toBe(400);
    expect((await call('PUT', '/settings/notifications', { digestTime: '8am' })).status).toBe(400);
    expect((await call('PUT', '/settings/secrets', {})).status).toBe(404);
  });
  it('does not leak secrets through settings/system', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-SECRET-VALUE'; process.env.RESEND_API_KEY = 're_SECRET'; process.env.APP_PASSWORD = 'pw-for-tests';
    const text = [await (await call('GET', '/settings')).text(), await (await call('GET', '/system')).text(), await (await call('GET', '/sources')).text()].join('\n');
    expect(text).not.toMatch(/SECRET-VALUE|re_SECRET|pw-for-tests|sk-ant/);
    delete process.env.ANTHROPIC_API_KEY; delete process.env.RESEND_API_KEY;
  });
  it('does not leak SQL/stack details on internal errors', async () => {
    const r = await call('POST', '/discover/00000000-0000-4000-8000-000000000000/decision', { decision: 'approve' });
    expect(r.status).toBe(404);
    expect(JSON.stringify(await j(r))).not.toMatch(/select|postgres|at /i);
  });
});

describe('companies, lists, categories', () => {
  it('CRUD + lists + categories + sources + funding with user-entered provenance', async () => {
    const cats = await j(await call('GET', '/categories'));
    expect(cats.length).toBeGreaterThan(20);
    const created = await j(await call('POST', '/companies', { name: 'Acme Analytics', website: 'acme.io', careers_url: 'https://jobs.lever.co/acme', hq_city: 'Bengaluru', stage: 'series_a', description: 'B2B SaaS marketing analytics for D2C brands', category_ids: [cats.find((c: any) => c.name === 'MarTech').id] }));
    expect(created.created).toBe(true);
    const dup = await call('POST', '/companies', { name: 'Acme Analytics Pvt Ltd' });
    expect((await j(dup)).created).toBe(false);
    const list = await j(await call('POST', '/lists', { name: 'My targets' }));
    expect((await call('PUT', `/lists/${list.id}/companies/${created.id}`)).status).toBe(200);
    const co = await j(await call('GET', `/companies/${created.id}`));
    expect(co.lists.map((l: any) => l.name)).toContain('My targets');
    expect(co.categories.map((c: any) => c.name)).toEqual(['MarTech']);
    expect(co.sources.map((s: any) => s.source_key).sort()).toEqual(['lever', 'website_feed']);
    expect(co.fit_score).not.toBeNull();
    expect(co.field_provenance.website).toMatchObject({ verified: true });
    await call('POST', `/companies/${created.id}/funding`, { round: 'series_a', amount_text: '$8M', investors: ['Elevation Capital'], source_url: 'https://news.example.com/x' });
    const funding = (await j(await call('GET', `/companies/${created.id}`))).funding;
    expect(funding[0]).toMatchObject({ round: 'series_a', verified: true });
    await call('POST', `/companies/${created.id}/funding`, { round: 'seed' });
    expect((await j(await call('GET', `/companies/${created.id}`))).funding.find((f: any) => f.round === 'seed').verified).toBe(false);
    const patched = await j(await call('PATCH', `/companies/${created.id}`, { tracking_status: 'priority', notes: 'call founder' }));
    expect(patched).toMatchObject({ tracking_status: 'priority', notes: 'call founder' });
    expect((await j(await call('GET', '/companies?tracking=priority'))).total).toBe(1);
    expect((await j(await call('GET', '/companies?q=analytics'))).total).toBe(1);
    expect((await j(await call('GET', `/companies?list=${list.id}`))).total).toBe(1);
    await call('PATCH', `/companies/${created.id}`, { tracking_status: 'archived' });
    expect((await j(await call('GET', '/companies'))).total).toBe(0);
    expect((await j(await call('GET', '/companies?archived=true&tracking=archived'))).total).toBe(1);
    expect((await call('DELETE', `/companies/${created.id}`)).status).toBe(200);
    expect((await call('GET', `/companies/${created.id}`)).status).toBe(404);
    const newCat = await j(await call('POST', '/categories', { name: 'Climate Tech', keywords: ['carbon'] }));
    expect(newCat.name).toBe('Climate Tech');
    expect((await call('DELETE', `/categories/${newCat.id}`)).status).toBe(200);
  });
  it('imports CSV (as text/csv or JSON)', async () => {
    const r = await j(await call('POST', '/companies/import', { csv: 'name,website,city\nZed,zed.io,Pune\nZed,zed.io,Pune\n' }));
    expect(r).toMatchObject({ created: 1, skippedDuplicates: 1 });
    const r2 = await j(await dispatch(new Request('http://app.test/api/companies/import', { method: 'POST', headers: { host: 'app.test', cookie, 'content-type': 'text/csv' }, body: 'name\nYoyo Labs\n' })));
    expect(r2.created).toBe(1);
  });
  it('rejects attaching restricted/manual sources to a company', async () => {
    const c = await j(await call('POST', '/companies', { name: 'Acme' }));
    expect((await call('POST', `/companies/${c.id}/sources`, { source_key: 'naukri', identifier: 'x' })).status).toBe(400);
    expect((await call('POST', `/companies/${c.id}/sources`, { source_key: 'greenhouse', identifier: 'acme' })).status).toBe(201);
  });
});

describe('end-to-end with demo data (all clearly labelled)', () => {
  it('radar, jobs, discover queue, opportunities, outreach drafts, pipeline, search, export, purge', async () => {
    await seedDemo();
    const radar = await j(await call('GET', '/radar'));
    expect(radar.counts.demo_companies).toBe(4);
    expect(radar.highPriority.length).toBeGreaterThan(0);
    expect(radar.highPriority[0].company_name).toMatch(/\(Demo\)/);
    expect(radar.system.worker.alive).toBe(false);
    expect(radar.system.sources.restricted).toBeGreaterThan(0);

    const jobs = await j(await call('GET', '/jobs'));
    expect(jobs.rows.map((r: any) => r.title)).not.toContain('Business Development Executive'); // junior filtered by default
    expect((await j(await call('GET', '/jobs?filtered=true'))).rows.map((r: any) => r.title)).toContain('Business Development Executive');
    const top = jobs.rows[0];
    const detail = await j(await call('GET', `/jobs/${top.id}`));
    expect(detail.opportunity.breakdown.components).toHaveLength(5);
    expect(detail.sightings[0].url).toMatch(/^https:\/\/example\.com\/demo\//);
    await call('PATCH', `/jobs/${top.id}`, { status: 'saved' });
    expect((await j(await call('GET', '/jobs?view=saved'))).rows).toHaveLength(1);
    expect((await call('PATCH', `/jobs/${top.id}`, { status: 'bogus' })).status).toBe(400);

    const q = await j(await call('GET', '/discover'));
    expect(q.queue.map((c: any) => c.name)).toEqual(['Pending Pixel (Demo)']);
    expect((await j(await call('POST', `/discover/${q.queue[0].id}/decision`, { decision: 'watchlist' }))).status).toBe('watchlist');
    expect((await j(await call('GET', '/discover'))).queue).toHaveLength(0);

    const opps = await j(await call('GET', '/opportunities?minScore=70'));
    const opp = opps[0];
    const pipe = await j(await call('POST', `/opportunities/${opp.id}/pipeline`, {}));
    expect(pipe.stage).toMatch(/identified|contact_identified|shortlisted/);
    expect((await j(await call('PATCH', `/pipeline/${pipe.id}`, { stage: 'contacted', next_follow_up_at: new Date(Date.now() + 86_400_000).toISOString() }))).stage).toBe('contacted');
    const ov = await j(await call('GET', '/pipeline'));
    expect(ov.overview.byStage.contacted).toBe(1);
    expect(ov.overview.active).toBe(1);

    const out = await j(await call('POST', `/opportunities/${opp.id}/outreach`, { kinds: ['linkedin_connection', 'email'] }));
    expect(out.messages).toHaveLength(2);
    expect(out.messages.every((m: any) => m.status === 'draft')).toBe(true);

    const s = await j(await call('GET', '/search?q=growth'));
    expect(s.hits.some((h: any) => h.type === 'jobs')).toBe(true);
    expect((await j(await call('GET', '/search?q=x'))).hits).toEqual([]);
    const sc = await j(await call('GET', '/search?q=northwind&types=companies'));
    expect(sc.hits.map((h: any) => h.title)).toEqual(['Northwind Signals (Demo)']);

    const ex = await call('GET', '/export');
    expect(ex.headers.get('content-disposition')).toMatch(/attachment/);
    expect(JSON.parse(await ex.text()).tables.companies.length).toBe(4);

    expect((await call('POST', '/purge', { scope: 'everything' })).status).toBe(400); // needs explicit confirmation
    expect((await call('POST', '/purge', { scope: 'everything', confirm: 'DELETE' })).status).toBe(200);
    expect((await db`select count(*)::int as n from companies`)[0].n).toBe(0);
  });

  it('removing demo data removes only demo data', async () => {
    await call('POST', '/companies', { name: 'Real Co' });
    await seedDemo();
    expect((await call('DELETE', '/demo')).status).toBe(200);
    const left = await db`select name from companies`;
    expect(left.map((c) => c.name)).toEqual(['Real Co']);
    expect((await db`select count(*)::int as n from activities`)[0].n).toBe(0);
    expect((await db`select count(*)::int as n from jobs`)[0].n).toBe(0);
  });

  it('source endpoints: status labels, restricted cannot be run or enabled, manual run reports honestly', async () => {
    const src = await j(await call('GET', '/sources'));
    const by = Object.fromEntries(src.map((s: any) => [s.key, s]));
    expect(by.naukri.status).toBe('restricted');
    expect(by.linkedin_official_api.status).toBe('restricted');
    expect(by.linkedin_search.status).toBe('not_connected');
    expect(by.linkedin_manual.status).toBe('active');
    expect(['connected', 'not_connected']).toContain(by.greenhouse.status);
    expect((await call('POST', '/sources/naukri/run', {})).status).toBe(400);
    expect((await call('PATCH', '/sources/wellfound', { enabled: true })).status).toBe(400);
    expect((await call('PATCH', '/sources/greenhouse', { intervalMinutes: 5 })).status).toBe(400);
    expect((await call('PATCH', '/sources/greenhouse', { intervalMinutes: 120 })).status).toBe(200);
    const run = await j(await call('POST', '/sources/greenhouse/run', {}));
    expect(run.queued).toBe(false); // no worker alive → ran inline
    expect(run.status).toBe('skipped'); // no targets
    expect((await j(await call('GET', '/scheduler'))).worker.alive).toBe(false);
  });

  it('notification inbox endpoints: list, unread count, mark read (validated)', async () => {
    const co = await j(await call('POST', '/companies', { name: 'Acme Analytics', description: 'B2B SaaS analytics', stage: 'seed' }));
    await db`insert into notifications (kind, channel, subject, status, dedupe_key, payload) values ('alert', 'in_app', '90 · Test alert', 'sent', 'opp:x', ${db.json({ opportunityId: null, companyId: co.id } as never)})`;
    const box = await j(await call('GET', '/notifications/inbox'));
    expect(box.unread).toBe(1);
    expect(box.items[0].subject).toBe('90 · Test alert');
    expect((await call('POST', '/notifications/read', { ids: ['not-a-uuid'] })).status).toBe(400);
    expect((await j(await call('POST', '/notifications/read', { ids: [box.items[0].id] }))).marked).toBe(1);
    expect((await j(await call('GET', '/notifications/inbox?unread=true'))).items).toHaveLength(0);
    expect((await call('GET', '/notifications/inbox', undefined, {}, false)).status).toBe(401);
  });

  it('manual LinkedIn capture endpoint feeds the same pipeline', async () => {
    const co = await j(await call('POST', '/companies', { name: 'Acme Analytics', description: 'B2B SaaS analytics', stage: 'seed' }));
    const r = await j(await call('POST', '/activities/capture', { url: 'https://www.linkedin.com/posts/jane_hiring-9', text: "We're hiring a Head of Growth at Acme Analytics to build the commercial team.", companyId: co.id, author: 'Jane', isLeader: true }));
    expect(r.inserted).toBe(true);
    const acts = await j(await call('GET', `/activities?company=${co.id}`));
    expect(acts.rows[0]).toMatchObject({ source_key: 'linkedin_manual', url: 'https://www.linkedin.com/posts/jane_hiring-9' });
    expect(acts.rows[0].ai_summary).toBeTruthy();
    expect((await call('POST', '/activities/capture', { url: 'javascript:alert(1)', text: 'long enough text here' })).status).toBe(400);
    await call('PATCH', `/activities/${acts.rows[0].id}`, { saved: true, reviewed: true });
    expect((await j(await call('GET', '/activities?saved=true'))).rows).toHaveLength(1);
    expect((await j(await call('GET', '/activities?reviewed=false'))).rows).toHaveLength(0);
  });
});
