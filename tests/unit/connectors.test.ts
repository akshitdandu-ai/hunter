import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient, HttpError } from '@/server/connectors/http';
import { parseRobots, robotsAllows } from '@/server/connectors/robots';
import { ashby, detectAts, greenhouse, lever, smartrecruiters, workable } from '@/server/connectors/ats';
import { careersPage } from '@/server/connectors/careers';
import { fundingRss, newsRss, parseFeed, websiteFeed } from '@/server/connectors/feeds';
import { linkedinManual, linkedinSearch } from '@/server/connectors/linkedin';
import { ycDirectory } from '@/server/connectors/discovery';
import { restrictedConnectors } from '@/server/connectors/restricted';
import { ALL_CONNECTORS, getConnector } from '@/server/connectors';
import { createLogger } from '@/server/lib/logger';
import type { ConnectorContext, ConnectorTarget } from '@/server/connectors/types';

type Route = (url: string) => { status?: number; body?: unknown; text?: string; headers?: Record<string, string> } | undefined;

function fakeFetch(route: Route, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const r = route(url);
    if (!r) return new Response('not found', { status: 404 });
    const body = r.text ?? JSON.stringify(r.body);
    return new Response(body, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
}
const noSleep = async () => {};
const mkCtx = (route: Route, targets: ConnectorTarget[], config: Record<string, unknown> = {}, calls: string[] = []): ConnectorContext => ({
  http: createHttpClient({ fetchImpl: fakeFetch(route, calls), sleep: noSleep, minIntervalMs: 0 }), targets, config, log: createLogger('test'), now: new Date('2026-11-28T00:00:00Z'), since: null,
});
const T = (id: string, companyId = 'c1'): ConnectorTarget => ({ companyId, identifier: id, config: {} });

describe('http client', () => {
  beforeEach(() => { process.env.HTTP_BACKOFF_MS = '1000'; });
  afterEach(() => { process.env.HTTP_BACKOFF_MS = '0'; });
  it('retries 5xx/429 with backoff then succeeds, and counts retries', async () => {
    let n = 0; const sleeps: number[] = [];
    const http = createHttpClient({ fetchImpl: (async () => (++n < 3 ? new Response('busy', { status: 503 }) : new Response('{"ok":true}'))) as typeof fetch, sleep: async (ms) => { sleeps.push(ms); }, minIntervalMs: 0 });
    expect(await http.getJson('https://x.test/a')).toEqual({ ok: true });
    expect(http.stats.retries).toBe(2);
    expect(sleeps.filter((s) => s >= 1000).length).toBe(2);
  });
  it('honours Retry-After', async () => {
    let n = 0; const sleeps: number[] = [];
    const http = createHttpClient({ fetchImpl: (async () => (++n < 2 ? new Response('', { status: 429, headers: { 'retry-after': '7' } }) : new Response('{}'))) as typeof fetch, sleep: async (ms) => { sleeps.push(ms); }, minIntervalMs: 0 });
    await http.getJson('https://x.test/a');
    expect(sleeps).toContain(7000);
  });
  it('does not retry 404 and surfaces a typed error', async () => {
    let n = 0;
    const http = createHttpClient({ fetchImpl: (async () => { n++; return new Response('no', { status: 404 }); }) as typeof fetch, sleep: noSleep, minIntervalMs: 0 });
    await expect(http.getJson('https://x.test/a')).rejects.toMatchObject({ status: 404, kind: 'http' });
    expect(n).toBe(1);
  });
  it('gives up after max retries', async () => {
    const http = createHttpClient({ fetchImpl: (async () => new Response('x', { status: 500 })) as typeof fetch, sleep: noSleep, minIntervalMs: 0, retries: 2 });
    await expect(http.getText('https://x.test/a')).rejects.toBeInstanceOf(HttpError);
    expect(http.stats.requests).toBe(3);
  });
  it('respects robots.txt for HTML crawling and never fetches a disallowed path', async () => {
    const calls: string[] = [];
    const http = createHttpClient({ fetchImpl: fakeFetch((u) => (u.endsWith('/robots.txt') ? { text: 'User-agent: *\nDisallow: /careers' } : { text: 'hi' }), calls), sleep: noSleep, minIntervalMs: 0 });
    await expect(http.getText('https://co.test/careers', { respectRobots: true })).rejects.toMatchObject({ kind: 'robots' });
    expect(calls.some((c) => c.endsWith('/careers'))).toBe(false);
    expect((await http.getText('https://co.test/about', { respectRobots: true })).text).toBe('hi');
    expect(http.stats.robotsBlocked).toBe(1);
  });
});

describe('robots parser', () => {
  const rules = (t: string) => parseRobots(t, 'GTMRadarBot/0.1 (x)');
  it('longest match wins; Allow beats Disallow on ties', () => {
    const r = rules('User-agent: *\nDisallow: /private\nAllow: /private/public');
    expect(robotsAllows(r, '/private/x')).toBe(false);
    expect(robotsAllows(r, '/private/public/x')).toBe(true);
    expect(robotsAllows(r, '/other')).toBe(true);
  });
  it('prefers a specific agent group over *', () => {
    const r = rules('User-agent: *\nDisallow: /\n\nUser-agent: GTMRadarBot\nAllow: /');
    expect(robotsAllows(r, '/anything')).toBe(true);
  });
  it('supports wildcards, $ and crawl-delay; empty Disallow allows all', () => {
    const r = rules('User-agent: *\nDisallow: /*.pdf$\nCrawl-delay: 5');
    expect(robotsAllows(r, '/a/b.pdf')).toBe(false);
    expect(robotsAllows(r, '/a/b.pdf.html')).toBe(true);
    expect(r.crawlDelay).toBe(5);
    expect(robotsAllows(rules('User-agent: *\nDisallow:'), '/x')).toBe(true);
  });
});

describe('ATS connectors (synthetic fixtures)', () => {
  it('Greenhouse: fetch + normalise, decoding escaped HTML content', async () => {
    const route: Route = (u) => u.includes('/boards/acme/jobs') ? { body: { jobs: [{ id: 11, title: 'Head of Growth', updated_at: '2026-11-20T10:00:00Z', absolute_url: 'https://boards.greenhouse.io/acme/jobs/11', location: { name: 'Bengaluru, India' }, content: '&lt;p&gt;Own GTM &amp;amp; revenue.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Pipeline&lt;/li&gt;&lt;/ul&gt;', departments: [{ name: 'Growth' }] }] } } : undefined;
    const res = await greenhouse.fetch(mkCtx(route, [T('acme')]));
    expect(res.errors).toEqual([]);
    expect(res.items).toHaveLength(1);
    const [n] = greenhouse.normalize(res.items[0]);
    expect(n).toMatchObject({ kind: 'job', title: 'Head of Growth', locationRaw: 'Bengaluru, India', url: 'https://boards.greenhouse.io/acme/jobs/11', companyId: 'c1' });
    expect((n as { description: string }).description).toContain('Own GTM & revenue.');
    expect((n as { description: string }).description).toContain('• Pipeline');
    expect((n as { postedAt: Date }).postedAt.toISOString()).toBe('2026-11-20T10:00:00.000Z');
  });

  it('Lever: normalises lists, remote and createdAt', async () => {
    const route: Route = (u) => u.includes('/postings/acme') ? { body: [{ id: 'abc', text: 'Growth Lead', hostedUrl: 'https://jobs.lever.co/acme/abc', applyUrl: 'https://jobs.lever.co/acme/abc/apply', createdAt: 1_764_000_000_000, descriptionPlain: 'Lead growth.', lists: [{ text: 'You will', content: '<li>Own pipeline</li>' }], workplaceType: 'remote', categories: { location: 'India', team: 'Growth', commitment: 'Full-time' } }] } : undefined;
    const res = await lever.fetch(mkCtx(route, [T('acme')]));
    const [n] = lever.normalize(res.items[0]) as any[];
    expect(n.isRemote).toBe(true);
    expect(n.description).toContain('You will');
    expect(n.description).toContain('Own pipeline');
    expect(n.department).toBe('Growth');
    expect(n.postedAt).toBeInstanceOf(Date);
  });

  it('Ashby: skips unlisted jobs', async () => {
    const route: Route = (u) => u.includes('/job-board/acme') ? { body: { jobs: [{ id: '1', title: 'GTM Lead', location: 'Mumbai', isRemote: false, descriptionPlain: 'x', publishedAt: '2026-11-01T00:00:00Z', jobUrl: 'https://jobs.ashbyhq.com/acme/1' }, { id: '2', title: 'Hidden', isListed: false, jobUrl: 'u' }] } } : undefined;
    const res = await ashby.fetch(mkCtx(route, [T('acme')]));
    expect(res.items).toHaveLength(1);
    expect((ashby.normalize(res.items[0])[0] as any).title).toBe('GTM Lead');
  });

  it('Workable: builds location and telecommuting', async () => {
    const route: Route = (u) => u.includes('/accounts/acme') ? { body: { jobs: [{ title: 'Business Lead', shortcode: 'ABC', url: 'https://apply.workable.com/acme/j/ABC', city: 'Pune', country: 'India', telecommuting: false, description: '<p>Own it</p>', published_on: '2026-11-10' }] } } : undefined;
    const res = await workable.fetch(mkCtx(route, [T('acme')]));
    const n = workable.normalize(res.items[0])[0] as any;
    expect(n.locationRaw).toBe('Pune, India');
    expect(n.description).toBe('Own it');
  });

  it('SmartRecruiters: fetches detail only for plausibly senior titles', async () => {
    const calls: string[] = [];
    const route: Route = (u) => {
      if (u.endsWith('/postings?limit=100')) return { body: { content: [{ id: '1', name: 'Head of Partnerships', location: { city: 'Delhi', country: 'in' } }, { id: '2', name: 'Warehouse Associate', location: { city: 'Delhi' } }] } };
      if (u.endsWith('/postings/1')) return { body: { id: '1', name: 'Head of Partnerships', postingUrl: 'https://jobs.smartrecruiters.com/acme/1', jobAd: { sections: { jobDescription: { title: 'Role', text: '<p>Own partnerships</p>' } } } } };
      return undefined;
    };
    const res = await smartrecruiters.fetch(mkCtx(route, [T('acme')], {}, calls));
    expect(calls.some((c) => c.endsWith('/postings/1'))).toBe(true);
    expect(calls.some((c) => c.endsWith('/postings/2'))).toBe(false);
    expect((smartrecruiters.normalize(res.items[0])[0] as any).description).toContain('Own partnerships');
  });

  it('one failing company does not stop the others; error is attributed and typed', async () => {
    const route: Route = (u) => u.includes('/boards/good/jobs') ? { body: { jobs: [{ id: 1, title: 'GTM Manager', absolute_url: 'u1' }] } } : u.includes('/boards/bad/jobs') ? { status: 404, text: 'nope' } : undefined;
    const res = await greenhouse.fetch(mkCtx(route, [T('bad', 'c2'), T('good', 'c1')]));
    expect(res.items).toHaveLength(1);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toMatchObject({ target: 'bad', status: 404 });
  });

  it('detects the ATS from URLs and embeds', () => {
    expect(detectAts('https://boards.greenhouse.io/razorpayx/jobs/123')).toEqual({ sourceKey: 'greenhouse', identifier: 'razorpayx' });
    expect(detectAts('<iframe src="https://boards.greenhouse.io/embed/job_board?for=acme">')).toEqual({ sourceKey: 'greenhouse', identifier: 'acme' });
    expect(detectAts('https://jobs.lever.co/cred')).toEqual({ sourceKey: 'lever', identifier: 'cred' });
    expect(detectAts('https://jobs.ashbyhq.com/some-co')).toEqual({ sourceKey: 'ashby', identifier: 'some-co' });
    expect(detectAts('https://apply.workable.com/acme/')).toEqual({ sourceKey: 'workable', identifier: 'acme' });
    expect(detectAts('https://careers.smartrecruiters.com/AcmeInc')).toEqual({ sourceKey: 'smartrecruiters', identifier: 'AcmeInc' });
    expect(detectAts('https://example.com/careers')).toBeNull();
  });
});

describe('careers page connector', () => {
  const page = (body: string): Route => (u) => (u.endsWith('/robots.txt') ? { status: 404, text: '' } : { text: body });
  it('emits an ATS source hint when the page links to a known ATS', async () => {
    const res = await careersPage.fetch(mkCtx(page('<a href="https://jobs.lever.co/acme">Open roles</a>'), [{ companyId: 'c1', identifier: 'https://acme.test/careers', url: 'https://acme.test/careers', config: {} }]));
    const n = careersPage.normalize(res.items[0])[0];
    expect(n).toMatchObject({ kind: 'source_hint', sourceKey: 'lever', identifier: 'acme', companyId: 'c1' });
  });
  it('reads schema.org JobPosting JSON-LD', async () => {
    const ld = JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'JobPosting', title: 'Commercial Lead', description: '<p>Own revenue</p>', datePosted: '2026-11-15', url: 'https://acme.test/careers/commercial-lead', jobLocation: { address: { addressLocality: 'Gurugram', addressCountry: 'IN' } } }] });
    const res = await careersPage.fetch(mkCtx(page(`<script type="application/ld+json">${ld}</script>`), [{ companyId: 'c1', identifier: 'https://acme.test/careers', url: 'https://acme.test/careers', config: {} }]));
    const n = careersPage.normalize(res.items[0])[0] as any;
    expect(n).toMatchObject({ kind: 'job', title: 'Commercial Lead', locationRaw: 'Gurugram, IN', description: 'Own revenue' });
  });
  it('reports (does not guess) when a page has neither', async () => {
    const res = await careersPage.fetch(mkCtx(page('<html><body><div id="root"></div></body></html>'), [{ companyId: 'c1', identifier: 'https://acme.test/careers', url: 'https://acme.test/careers', config: {} }]));
    expect(res.items).toHaveLength(0);
    expect(res.errors[0].message).toMatch(/no ATS link or JobPosting/);
  });
  it('does not fetch a page robots.txt disallows', async () => {
    const calls: string[] = [];
    const route: Route = (u) => (u.endsWith('/robots.txt') ? { text: 'User-agent: *\nDisallow: /careers' } : { text: 'x' });
    const res = await careersPage.fetch(mkCtx(route, [{ companyId: 'c1', identifier: 'https://acme.test/careers', url: 'https://acme.test/careers', config: {} }], {}, calls));
    expect(res.errors[0].kind).toBe('robots');
    expect(calls.filter((c) => c.endsWith('/careers'))).toHaveLength(0);
  });
});

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>T</title>
<item><title>Acme raises $8M in Series A led by Elevation</title><link>https://news.test/acme-series-a?utm_source=rss</link><guid>g1</guid><pubDate>Thu, 26 Nov 2026 06:00:00 GMT</pubDate><description>&lt;p&gt;Bengaluru-based Acme raised funding.&lt;/p&gt;</description><dc:creator>Reporter</dc:creator></item>
<item><title>Old story</title><link>https://news.test/old</link><guid>g2</guid><pubDate>Mon, 01 Jan 2026 06:00:00 GMT</pubDate></item></channel></rss>`;
const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title><entry><title>Launching Acme Agents</title><link rel="alternate" href="https://acme.test/blog/agents"/><id>tag:acme,1</id><updated>2026-11-25T00:00:00Z</updated><summary>We are launching a new product.</summary><author><name>Founder</name></author></entry></feed>`;

describe('feed connectors', () => {
  it('parses RSS 2.0 and Atom 1.0', () => {
    const r = parseFeed(RSS);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ title: 'Acme raises $8M in Series A led by Elevation', author: 'Reporter' });
    expect(r[0].summary).toBe('Bengaluru-based Acme raised funding.');
    const a = parseFeed(ATOM);
    expect(a[0]).toMatchObject({ title: 'Launching Acme Agents', link: 'https://acme.test/blog/agents', author: 'Founder' });
    expect(() => parseFeed('<html></html>')).toThrow(/not an RSS or Atom/);
  });
  it('funding_rss drops items older than maxAgeDays, tags funding source type, and isolates failing feeds', async () => {
    const route: Route = (u) => (u === 'https://good.test/feed' ? { text: RSS } : { status: 500 });
    const ctx = mkCtx(route, [], { feeds: [{ url: 'https://bad.test/feed', label: 'bad' }, { url: 'https://good.test/feed', label: 'good', type: 'funding' }], maxAgeDays: 14 });
    ctx.http = createHttpClient({ fetchImpl: fakeFetch(route), sleep: noSleep, minIntervalMs: 0, retries: 0 });
    const res = await fundingRss.fetch(ctx);
    expect(res.items).toHaveLength(1);
    expect(res.errors).toHaveLength(1);
    const n = fundingRss.normalize(res.items[0])[0] as any;
    expect(n).toMatchObject({ kind: 'activity', sourceType: 'funding', url: 'https://news.test/acme-series-a?utm_source=rss' });
  });
  it('website_feed discovers a feed from <link rel=alternate>, emits a hint, and reads entries', async () => {
    const route: Route = (u) => {
      if (u.endsWith('/robots.txt')) return { status: 404 };
      if (u === 'https://acme.test/') return { text: '<html><head><link rel="alternate" type="application/atom+xml" href="/blog/atom.xml"></head></html>' };
      if (u === 'https://acme.test/blog/atom.xml') return { text: ATOM };
      return undefined;
    };
    const res = await websiteFeed.fetch(mkCtx(route, [{ companyId: 'c1', companySourceId: 's1', identifier: 'https://acme.test/', url: 'https://acme.test/', config: {} }], { maxAgeDays: 400 }));
    const norm = res.items.flatMap((r) => websiteFeed.normalize(r));
    expect(norm.find((n) => n.kind === 'source_hint')).toMatchObject({ sourceKey: 'website_feed', identifier: 'https://acme.test/blog/atom.xml', replacesSourceId: 's1' });
    expect(norm.find((n) => n.kind === 'activity')).toMatchObject({ title: 'Launching Acme Agents', sourceType: 'blog', companyId: 'c1' });
  });
  it('website_feed reports when the site has no feed', async () => {
    const route: Route = (u) => (u.endsWith('/robots.txt') ? { status: 404 } : u === 'https://nofeed.test/' ? { text: '<html></html>' } : undefined);
    const ctx = mkCtx(route, [{ companyId: 'c1', identifier: 'https://nofeed.test/', url: 'https://nofeed.test/', config: {} }]);
    ctx.http = createHttpClient({ fetchImpl: fakeFetch(route), sleep: noSleep, minIntervalMs: 0, retries: 0 });
    const res = await websiteFeed.fetch(ctx);
    expect(res.errors[0].message).toMatch(/no RSS\/Atom feed/);
  });
  it('news_rss ships default feeds and is a feed-type connector', () => {
    expect((newsRss.defaultConfig!.feeds as unknown[]).length).toBeGreaterThan(2);
    expect(newsRss.kind).toBe('feed');
  });
});

describe('LinkedIn connectors', () => {
  it('manual capture normalises with provenance and founder typing', () => {
    const [n] = linkedinManual.normalize({ externalId: 'x', url: 'https://www.linkedin.com/posts/a-b_1', payload: { url: 'https://www.linkedin.com/posts/a-b_1', text: "We're hiring our first GTM lead. DM me.", author: 'Jane Founder', isLeader: true, companyName: 'Acme' } }) as any[];
    expect(n).toMatchObject({ sourceType: 'founder_post', authorIsLeader: true, url: 'https://www.linkedin.com/posts/a-b_1', companyHint: { name: 'Acme' } });
  });
  it('search connector declares its credential requirement and only keeps linkedin.com results', async () => {
    expect(linkedinSearch.requiredEnv).toEqual(['BRAVE_SEARCH_API_KEY']);
    const route: Route = (u) => u.startsWith('https://api.search.brave.com/') ? { body: { web: { results: [{ title: 'Jane on LinkedIn: We are hiring a Head of Growth', url: 'https://in.linkedin.com/posts/jane_hiring-1', description: 'snippet', page_age: '2026-11-20T00:00:00' }, { title: 'Unrelated', url: 'https://example.com/x' }] } } } : undefined;
    const res = await linkedinSearch.fetch(mkCtx(route, [{ companyId: 'c1', companyName: 'Acme', identifier: 'Acme', config: {} }]));
    expect(res.items).toHaveLength(1);
    const n = linkedinSearch.normalize(res.items[0])[0] as any;
    expect(n).toMatchObject({ author: 'Jane', title: 'We are hiring a Head of Growth', sourceType: 'linkedin_post' });
  });
});

describe('YC directory + restricted sources', () => {
  it('filters to active India-based relevant companies', async () => {
    const data = [
      { name: 'IndiaSaaS', slug: 'indiasaas', website: 'https://indiasaas.test', status: 'Active', all_locations: 'Bengaluru, Karnataka, India', industry: 'B2B', subindustry: 'Sales', batch: 'W25', launched_at: 5, one_liner: 'x' },
      { name: 'USOnly', status: 'Active', all_locations: 'San Francisco, CA, USA', industry: 'B2B' },
      { name: 'DeadIndia', status: 'Inactive', all_locations: 'Mumbai, India', industry: 'B2B' },
      { name: 'IndiaBio', status: 'Active', all_locations: 'Pune, India', industry: 'Healthcare', subindustry: 'Biotech' },
    ];
    const res = await ycDirectory.fetch(mkCtx(() => ({ body: data }), []));
    expect(res.items.map((i) => (i.payload as any).name)).toEqual(['IndiaSaaS']);
    expect(ycDirectory.normalize(res.items[0])[0]).toMatchObject({ kind: 'company_lead', name: 'IndiaSaaS', website: 'https://indiasaas.test' });
  });
  it('restricted connectors state their limitation and refuse to run', async () => {
    for (const c of restrictedConnectors) {
      expect(c.kind).toBe('restricted');
      expect(c.restriction?.reason.length).toBeGreaterThan(20);
      await expect(c.fetch(mkCtx(() => undefined, []))).rejects.toThrow(/restricted/);
    }
    const keys = restrictedConnectors.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(['linkedin_official_api', 'linkedin_jobs', 'wellfound', 'naukri', 'instahyre', 'yc_waas']));
  });
  it('registry has unique keys', () => {
    const keys = ALL_CONNECTORS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(getConnector('greenhouse')).toBe(greenhouse);
    expect(getConnector('nope')).toBeNull();
  });
});
