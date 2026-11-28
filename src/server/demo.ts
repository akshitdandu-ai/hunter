import { sql, type Sql } from './db';
import { createCompany } from './services/company';
import { upsertJob, analyzeJob } from './services/job';
import { upsertActivity, analyzeActivity } from './services/activity';
import { refreshCompany } from './services/opportunity';
import { upsertContact } from './services/people';
import { BatchBudget } from './services/ai';

const day = (n: number) => new Date(Date.now() - n * 86_400_000);

const GOOD = (title: string, extra = '') => `${title} at a fast-growing B2B SaaS company. You will own go-to-market strategy end to end, build the commercial function from scratch, define pricing and positioning, launch into new markets and verticals and own the revenue pipeline. You will report directly to the founder and CEO, make strategic decisions, lead a small team and negotiate with enterprise customers. 6+ years of experience in B2B SaaS growth or commercial roles. ${extra}`;

/**
 * DEMO DATA — fictional companies, clearly named "(Demo)", flagged is_demo, with source_key = 'demo'. It is pushed through the
 * real pipeline code so scoring/explanations are genuine, but nothing here is real market data. Remove it from Settings.
 */
export async function seedDemo(db: Sql = sql()) {
  const batch = new BatchBudget(0);
  const mk = async (name: string, o: Record<string, unknown>) => {
    const r = await createCompany({ name: `${name} (Demo)`, description: 'DEMO COMPANY — fictional, for illustration only. ' + (o.description as string), ...o, tracking_status: (o.tracking_status as never) ?? 'tracking', data_origin: 'manual' } as never, db);
    await db`update companies set is_demo = true where id = ${r.id}`;
    return r.id;
  };
  const demoJob = (title: string, desc: string, loc: string, ago: number, id: string) => ({ kind: 'job' as const, externalId: `demo:${id}`, title, description: desc, locationRaw: loc, isRemote: false, url: `https://example.com/demo/jobs/${id}`, postedAt: day(ago) });
  const demoNews = (title: string, content: string, ago: number, id: string) => ({ kind: 'activity' as const, externalId: `demo:${id}`, sourceType: 'news' as const, url: `https://example.com/demo/news/${id}`, title, content, publishedAt: day(ago) });

  const a = await mk('Northwind Signals', { website: 'https://northwind-signals.example.com', description: 'B2B SaaS marketing analytics platform for D2C brands and quick commerce teams.', stage: 'series_a', hq_city: 'Bengaluru' });
  const b = await mk('Kestrel Commerce', { website: 'https://kestrel-commerce.example.com', description: 'Commerce enablement and retail technology SaaS for D2C brands.', stage: 'seed', hq_city: 'Gurgaon' });
  const c = await mk('Lumen Outbound', { website: 'https://lumen-outbound.example.com', description: 'Sales tech and revenue intelligence platform with AI agents for outbound.', stage: 'series_b', hq_city: 'Mumbai' });
  const pend = await mk('Pending Pixel', { website: 'https://pending-pixel.example.com', description: 'AdTech startup discovered from news.', stage: 'seed', hq_city: 'Pune', tracking_status: 'pending_review', data_origin: 'discovered' });
  await db`update companies set tracking_status = 'pending_review', data_origin = 'discovered', discovery_reason = 'DEMO — would have been found via a funding news item', recommended_tracking = 'watchlist' where name = 'Pending Pixel (Demo)'`;

  await upsertContact({ company_id: a, name: 'Demo Founder', title: 'Co-founder & CEO', provenance: 'manual', why_relevant: 'DEMO contact (fictional).' }, db);
  await upsertContact({ company_id: c, name: 'Demo Revenue Lead', title: 'Head of GTM', provenance: 'manual', why_relevant: 'DEMO contact (fictional).' }, db);

  const jobs: [string, ReturnType<typeof demoJob>][] = [
    [a, demoJob('Head of Growth', GOOD('Head of Growth'), 'Bengaluru, India', 2, 'a-hog')],
    [a, demoJob('Business Development Executive', 'Cold calling and daily calls. Fresher welcome. 0-2 years of experience.', 'Bengaluru, India', 1, 'a-bde')],
    [b, demoJob('Business Lead — Quick Commerce', GOOD('Business Lead', 'You will build the new quick-commerce vertical from zero to one.'), 'Gurgaon, India', 4, 'b-bl')],
    [c, demoJob('GTM Manager', GOOD('GTM Manager', 'Own enterprise GTM and partnerships.'), 'Mumbai, India', 6, 'c-gm')],
    [c, demoJob('Account Executive', 'Close inbound leads. 1-3 years of sales experience. Target-driven.', 'Mumbai, India', 3, 'c-ae')],
  ];
  for (const [cid, j] of jobs) { const r = await upsertJob(j, cid, 'demo', db); await analyzeJob(r.id, { force: true, batch }, db); }

  const news: [string, ReturnType<typeof demoNews>][] = [
    [a, demoNews('Northwind Signals (Demo) raises $9 million in Series A led by Elevation Capital', 'DEMO ARTICLE. The Bengaluru-based B2B SaaS startup said it raised funding led by Elevation Capital to expand into the Middle East.', 12, 'n1')],
    [b, demoNews('Kestrel Commerce (Demo) is hiring a Head of Growth to build the commercial team', 'DEMO ARTICLE. The Gurgaon-based company said it is expanding its sales team.', 3, 'n2')],
    [c, demoNews('Lumen Outbound (Demo) launches an AI agent platform and expands into Southeast Asia', 'DEMO ARTICLE. The Mumbai-based company announced a new product and market expansion.', 5, 'n3')],
  ];
  for (const [cid, n] of news) { const r = await upsertActivity(n, cid, 'demo', null, db); await analyzeActivity(r.id, { batch }, db); }
  for (const id of [a, b, c]) await refreshCompany(id, { batch }, db);
  await refreshCompany(pend, { batch, fitOnly: true }, db);
  return { companies: 4 };
}

export async function removeDemo(db: Sql = sql()) {
  await db`delete from activities where source_key = 'demo'`;
  await db`delete from jobs where source_key = 'demo'`;
  const r = await db`delete from companies where is_demo`;
  return { removedCompanies: r.count };
}

export async function hasDemo(db: Sql = sql()) {
  const [r] = await db`select count(*)::int as n from companies where is_demo`;
  return r.n > 0;
}
