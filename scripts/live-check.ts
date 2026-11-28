/**
 * Live connector check — runs the REAL connectors (fetch + normalize) against the REAL services and prints what came back.
 * No database needed.   npx tsx scripts/live-check.ts [greenhouse:slug lever:slug ashby:slug workable:slug smartrecruiters:id feeds yc]
 * Defaults use well-known public boards purely to prove the parsers work on live payloads.
 */
import { createHttpClient } from '../src/server/connectors/http';
import { ashby, greenhouse, lever, smartrecruiters, workable } from '../src/server/connectors/ats';
import { fundingRss, newsRss, parseFeed } from '../src/server/connectors/feeds';
import { ycDirectory } from '../src/server/connectors/discovery';
import { createLogger } from '../src/server/lib/logger';
import type { Connector, NormalizedItem } from '../src/server/connectors/types';

const http = createHttpClient({ minIntervalMs: 1500, retries: 1 });
const log = createLogger('live');
const rows: { check: string; ok: boolean; detail: string }[] = [];

async function jobs(c: Connector, id: string) {
  const name = `${c.key}:${id}`;
  try {
    const r = await c.fetch({ http, targets: [{ companyId: 'x', identifier: id, config: {} }], config: {}, log, now: new Date(), since: null });
    if (r.errors.length) throw new Error(r.errors[0].message);
    const items = r.items.flatMap((i) => c.normalize(i)).filter((i): i is Extract<NormalizedItem, { kind: 'job' }> => i.kind === 'job');
    const withDesc = items.filter((i) => (i.description ?? '').length > 80).length;
    const withUrl = items.filter((i) => /^https?:\/\//.test(i.url)).length;
    const withDate = items.filter((i) => i.postedAt).length;
    const s = items[0];
    rows.push({ check: name, ok: items.length > 0 && withUrl === items.length, detail: `${items.length} jobs · ${withDesc} with description · ${withDate} with date · ${withUrl} with URL · e.g. "${s?.title}" @ ${s?.locationRaw ?? 'n/a'}` });
  } catch (e) { rows.push({ check: name, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
}

async function feed(c: Connector, label: string, url?: string) {
  try {
    const cfg = url ? { feeds: [{ url, label, type: 'news' }], maxAgeDays: 3650 } : { ...c.defaultConfig, maxAgeDays: 3650 };
    const r = await c.fetch({ http, targets: [], config: cfg, log, now: new Date(), since: null });
    const items = r.items.flatMap((i) => c.normalize(i));
    rows.push({ check: label, ok: items.length > 0, detail: `${items.length} items, ${r.errors.length} feed error(s)${r.errors[0] ? ` (${r.errors.map((e) => `${e.target}: ${e.message}`).join(' | ').slice(0, 200)})` : ''}${items[0] && items[0].kind === 'activity' ? ` · e.g. "${items[0].title?.slice(0, 70)}"` : ''}` });
  } catch (e) { rows.push({ check: label, ok: false, detail: e instanceof Error ? e.message : String(e) }); }
}

const args = process.argv.slice(2);
const want = (k: string) => !args.length || args.some((a) => a.startsWith(k));
const arg = (k: string, d: string[]) => args.filter((a) => a.startsWith(`${k}:`)).map((a) => a.split(':')[1]).concat(args.some((a) => a.startsWith(`${k}:`)) ? [] : d);

if (want('greenhouse')) for (const s of arg('greenhouse', ['airbnb'])) await jobs(greenhouse, s);
if (want('lever')) for (const s of arg('lever', ['palantir'])) await jobs(lever, s);
if (want('ashby')) for (const s of arg('ashby', ['ashby'])) await jobs(ashby, s);
if (want('workable')) for (const s of arg('workable', ['workable'])) await jobs(workable, s);
if (want('smartrecruiters')) for (const s of arg('smartrecruiters', ['smartrecruiters'])) await jobs(smartrecruiters, s);
if (want('feeds')) {
  await feed(newsRss, 'news_rss (default feeds)');
  await feed(fundingRss, 'funding_rss (default feeds)');
}
if (want('yc')) {
  try {
    const r = await ycDirectory.fetch({ http, targets: [], config: { maxResults: 200 }, log, now: new Date(), since: null });
    const items = r.items.flatMap((i) => ycDirectory.normalize(i));
    rows.push({ check: 'yc_directory', ok: items.length > 0, detail: `${items.length} India-based relevant companies · e.g. ${items.slice(0, 3).map((i) => (i.kind === 'company_lead' ? i.name : '')).join(', ')}` });
  } catch (e) { rows.push({ check: 'yc_directory', ok: false, detail: e instanceof Error ? e.message : String(e) }); }
}
void parseFeed;
for (const r of rows) console.log(`${r.ok ? '✓' : '✗'} ${r.check.padEnd(34)} ${r.detail}`);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
