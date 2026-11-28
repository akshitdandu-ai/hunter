import { XMLParser } from 'fast-xml-parser';
import type { Connector, ConnectorContext, FetchError, FetchResult, NormalizedItem, RawItem } from './types';
import { forEachTarget } from './ats';
import { decodeEntities, shortHash, stripHtml } from '../lib/text';
import { HttpError } from './http';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', processEntities: true, trimValues: true });

export interface FeedEntry { id: string; title: string; link: string; published: Date | null; summary: string | null; author: string | null; publisher: string | null }

const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return text((v as Record<string, unknown>)['#text']);
  return String(v);
};
const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** Parses RSS 2.0 and Atom 1.0. Throws if the document is neither. */
export function parseFeed(xml: string): FeedEntry[] {
  let doc: Record<string, any>;
  try { doc = parser.parse(xml); } catch (e) { throw new Error(`invalid XML: ${e instanceof Error ? e.message : e}`); }
  if (doc.rss?.channel || doc['rdf:RDF']) {
    const channel = doc.rss?.channel ?? doc['rdf:RDF'];
    return arr<any>(channel.item ?? doc['rdf:RDF']?.item).map((it) => {
      const link = text(it.link) || text(it.guid);
      const d = text(it.pubDate) || text(it['dc:date']);
      return {
        id: text(it.guid) || link, title: decodeEntities(text(it.title)), link,
        published: d && !Number.isNaN(+new Date(d)) ? new Date(d) : null,
        summary: stripHtml(text(it['content:encoded']) || text(it.description)) || null,
        author: text(it['dc:creator']) || text(it.author) || null, publisher: text(it.source) || null,
      };
    }).filter((e) => e.link && e.title);
  }
  if (doc.feed) {
    return arr<any>(doc.feed.entry).map((e) => {
      const links = arr<any>(e.link);
      const alt = links.find((l) => !l['@_rel'] || l['@_rel'] === 'alternate') ?? links[0];
      const d = text(e.published) || text(e.updated);
      return {
        id: text(e.id) || alt?.['@_href'], title: decodeEntities(text(e.title)), link: alt?.['@_href'] ?? '',
        published: d && !Number.isNaN(+new Date(d)) ? new Date(d) : null,
        summary: stripHtml(text(e.content) || text(e.summary)) || null, author: text(e.author?.name) || null, publisher: null,
      };
    }).filter((e) => e.link && e.title);
  }
  throw new Error('document is not an RSS or Atom feed');
}

export interface FeedConfig { url: string; label?: string; type?: 'news' | 'funding' | 'blog' }

const googleNews = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;

function feedConnector(o: { key: string; name: string; description: string; feeds: FeedConfig[]; interval: number; sourceType: 'news' | 'funding' }): Connector {
  return {
    key: o.key, name: o.name, group: 'news', kind: 'feed', needsTargets: false, targetSource: 'none', defaultIntervalMinutes: o.interval, minIntervalMs: 1500,
    description: o.description,
    notes: 'Default feed URLs are starting points and have not been verified from this build environment — failures show up in Source health. Edit the list under Settings → Sources.',
    defaultConfig: { feeds: o.feeds, maxAgeDays: 14 },
    async fetch(ctx: ConnectorContext): Promise<FetchResult> {
      const feeds = ((ctx.config.feeds as FeedConfig[] | undefined) ?? []).filter((f) => f?.url);
      const maxAge = Number(ctx.config.maxAgeDays ?? 14) * 86_400_000;
      const items: RawItem[] = []; const errors: FetchError[] = [];
      const t0 = Date.now(); const budget = Number(ctx.config.maxRunMs ?? 240_000);
      for (const f of feeds) {
        if (Date.now() - t0 > budget) { errors.push({ target: f.label ?? f.url, message: 'skipped: run time budget exhausted (earlier feeds were slow or failing)' }); continue; }
        try {
          const { text: xml } = await ctx.http.getText(f.url, { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
          for (const e of parseFeed(xml)) {
            if (e.published && +ctx.now - +e.published > maxAge) continue;
            items.push({ externalId: `${o.key}:${shortHash(e.id || e.link)}`, url: e.link, payload: { ...e, feedLabel: f.label ?? f.url, feedType: f.type ?? o.sourceType }, type: 'entry' });
          }
        } catch (e) {
          errors.push({ target: f.label ?? f.url, message: e instanceof Error ? e.message : String(e), status: e instanceof HttpError ? e.status : null, kind: e instanceof HttpError ? e.kind : undefined });
        }
      }
      return { items, errors, targetsAttempted: feeds.length };
    },
    normalize(raw): NormalizedItem[] {
      const e = raw.payload as FeedEntry & { feedLabel: string; feedType: string };
      return [{
        kind: 'activity', externalId: raw.externalId, sourceType: e.feedType === 'funding' ? 'funding' : e.feedType === 'blog' ? 'blog' : 'news', url: e.link,
        title: e.title, content: e.summary, author: e.author ?? e.publisher, publishedAt: e.published,
      }];
    },
  };
}

export const newsRss = feedConnector({
  key: 'news_rss', name: 'Industry & company news (RSS)', interval: 720, sourceType: 'news',
  description: 'RSS/Atom feeds of Indian startup and SaaS publications plus Google News RSS searches for GTM/commercial hiring and expansion news.',
  feeds: [
    { url: 'https://inc42.com/feed/', label: 'Inc42', type: 'news' },
    { url: 'https://yourstory.com/feed', label: 'YourStory', type: 'news' },
    { url: googleNews('(startup OR SaaS) India "head of growth" OR "chief revenue officer" OR "head of GTM" appointed'), label: 'Google News: GTM leadership moves', type: 'news' },
    { url: googleNews('India startup expands launches new market SaaS OR martech OR adtech'), label: 'Google News: expansion & launches', type: 'news' },
    { url: googleNews('India startup layoffs OR "shuts down" OR "hiring freeze" SaaS OR tech'), label: 'Google News: negative signals', type: 'news' },
  ],
});

export const fundingRss = feedConnector({
  key: 'funding_rss', name: 'Funding news (RSS)', interval: 1440, sourceType: 'funding',
  description: 'Funding-focused feeds (Entrackr, Inc42 funding, Google News RSS for Series A/B/seed rounds in Indian SaaS, MarTech, AI and commerce tech).',
  feeds: [
    { url: 'https://entrackr.com/feed', label: 'Entrackr', type: 'funding' },
    { url: googleNews('India startup raises "Series A" SaaS OR AI OR martech OR adtech OR ecommerce'), label: 'Google News: Series A', type: 'funding' },
    { url: googleNews('India startup raises "Series B" SaaS OR AI OR martech OR adtech OR ecommerce'), label: 'Google News: Series B', type: 'funding' },
    { url: googleNews('India startup raises seed funding B2B SaaS OR AI OR "quick commerce" OR D2C'), label: 'Google News: Seed', type: 'funding' },
  ],
});

// ───────────────────────── company website blogs / press ─────────────────────────

const FEED_GUESSES = ['/feed', '/blog/feed', '/rss.xml', '/feed.xml', '/blog/rss.xml', '/index.xml', '/news/feed'];

function discoverFeedUrls(html: string, base: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (/rel=["']alternate["']/i.test(tag) && /type=["']application\/(rss|atom)\+xml["']/i.test(tag)) {
      const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
      if (href) { try { found.push(new URL(decodeEntities(href), base).toString()); } catch { /* skip */ } }
    }
  }
  return found;
}

export const websiteFeed: Connector = {
  key: 'website_feed', name: 'Company blogs & press pages', group: 'company_site', kind: 'targeted', needsTargets: true, targetSource: 'company_sources',
  defaultIntervalMinutes: 480, minIntervalMs: 2000, defaultConfig: { maxAgeDays: 45 },
  description: 'Discovers and reads each company website\'s RSS/Atom feed (blog, news, press). robots.txt respected. Companies without a feed are reported, not scraped.',
  async fetch(ctx) {
    const maxAge = Number(ctx.config.maxAgeDays ?? 45) * 86_400_000;
    return forEachTarget(ctx, async (t) => {
      const raws: RawItem[] = [];
      let feedUrl: string | null = /\.(xml|rss|atom)$|\/feed\/?$|\/rss\/?$/i.test(t.identifier) ? t.identifier : null;
      if (!feedUrl) {
        const home = t.url ?? (t.identifier.startsWith('http') ? t.identifier : `https://${t.identifier}`);
        const page = await ctx.http.getText(home, { respectRobots: true, accept: 'text/html' });
        const cands = discoverFeedUrls(page.text, page.finalUrl);
        for (const g of FEED_GUESSES) { if (cands.length) break; try { cands.push(new URL(g, page.finalUrl).toString()); } catch { /* skip */ } }
        for (const c of cands) {
          try {
            const r = await ctx.http.getText(c, { respectRobots: true, accept: 'application/rss+xml, application/atom+xml, application/xml' });
            parseFeed(r.text); feedUrl = c; break;
          } catch { /* try next candidate */ }
        }
        if (!feedUrl) throw new Error('no RSS/Atom feed found on the website');
        if (t.companyId) raws.push({ externalId: `hint:${t.companyId}:feed:${feedUrl}`, url: feedUrl, type: 'hint', payload: { companyId: t.companyId, feedUrl }, target: t });
      }
      const { text: xml } = await ctx.http.getText(feedUrl, { respectRobots: true, accept: 'application/rss+xml, application/atom+xml, application/xml' });
      for (const e of parseFeed(xml)) {
        if (e.published && +ctx.now - +e.published > maxAge) continue;
        raws.push({ externalId: `site:${t.companyId}:${shortHash(e.id || e.link)}`, url: e.link, type: 'entry', payload: e, target: t });
      }
      return raws;
    });
  },
  normalize(raw): NormalizedItem[] {
    if (raw.type === 'hint') {
      const p = raw.payload as { companyId: string; feedUrl: string };
      return [{ kind: 'source_hint', companyId: p.companyId, sourceKey: 'website_feed', identifier: p.feedUrl, url: p.feedUrl, replacesSourceId: raw.target?.companySourceId }];
    }
    const e = raw.payload as FeedEntry;
    const press = /press|news|announce|release/i.test(raw.url);
    return [{ kind: 'activity', externalId: raw.externalId, companyId: raw.target?.companyId, sourceType: press ? 'press_release' : 'blog', url: e.link, title: e.title, content: e.summary, author: e.author, publishedAt: e.published }];
  },
};
