import type { Connector, NormalizedItem } from './types';
import { forEachTarget } from './ats';
import { env } from '../env';
import { shortHash } from '../lib/text';

/** Payload shape for manually captured LinkedIn content (pasted by the user — fully compliant, no automated access). */
export interface LinkedInCapture {
  url: string; text: string; author?: string | null; authorTitle?: string | null; companyName?: string | null; companyId?: string | null;
  kind?: 'post' | 'article' | 'job' | 'announcement'; publishedAt?: string | null; isLeader?: boolean;
}

export function captureToNormalized(c: LinkedInCapture): NormalizedItem {
  const sourceType = c.kind === 'job' ? 'job_posting' : c.kind === 'article' ? 'linkedin_article' : c.isLeader ? 'founder_post' : 'linkedin_post';
  return {
    kind: 'activity', externalId: `li-manual:${shortHash(c.url)}`, companyId: c.companyId ?? null,
    companyHint: c.companyName ? { name: c.companyName } : undefined, sourceType, url: c.url, title: c.text.split(/\n|(?<=[.!?])\s/)[0]?.slice(0, 140) || null,
    content: c.text, author: c.author ?? null, publishedAt: c.publishedAt ? new Date(c.publishedAt) : null, authorIsLeader: !!c.isLeader,
  };
}

export const linkedinManual: Connector = {
  key: 'linkedin_manual', name: 'LinkedIn — manual capture', group: 'linkedin', kind: 'manual', needsTargets: false, targetSource: 'none', defaultIntervalMinutes: 1440,
  description: 'You paste a LinkedIn post, article or job URL plus its text into Activity → Capture. It goes through the same dedupe, AI analysis, signals and scoring as automated sources. No automated LinkedIn access is involved.',
  async fetch() { return { items: [], errors: [], targetsAttempted: 0 }; },
  normalize(raw) { return [captureToNormalized(raw.payload as LinkedInCapture)]; },
};

interface BraveResult { title: string; url: string; description?: string; age?: string; page_age?: string }

/**
 * LinkedIn visibility through a public web-search index (Brave Search API). We only receive the title/snippet/URL that the
 * search engine already publishes — nothing is fetched from linkedin.com, and no LinkedIn login or session is used.
 * Coverage is partial and index-dependent; it complements, not replaces, manual capture.
 */
export const linkedinSearch: Connector = {
  key: 'linkedin_search', name: 'LinkedIn — public search index (Brave Search API)', group: 'linkedin', kind: 'targeted', needsTargets: true, targetSource: 'tracked_companies',
  requiredEnv: ['BRAVE_SEARCH_API_KEY'], defaultIntervalMinutes: 720, minIntervalMs: 1200, defaultConfig: { maxCompaniesPerRun: 15, freshness: 'pm' },
  description: 'Searches the public web index for recent LinkedIn posts/articles about each tracked company (hiring, launches, funding). Snippets only; requires a Brave Search API key.',
  notes: 'Implemented against the documented Brave Search API; not exercised against the live API in this build (no credentials in the build environment).',
  async fetch(ctx) {
    const max = Number(ctx.config.maxCompaniesPerRun ?? 15);
    const freshness = String(ctx.config.freshness ?? 'pm');
    const targets = ctx.targets.slice(0, max);
    return forEachTarget({ ...ctx, targets }, async (t) => {
      const name = t.companyName ?? t.identifier;
      const q = `site:linkedin.com ("${name}") (hiring OR "we're hiring" OR launch OR funding OR expansion OR "joins as")`;
      const data = await ctx.http.getJson<{ web?: { results?: BraveResult[] } }>(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=10&freshness=${freshness}&country=in`,
        { headers: { 'x-subscription-token': env.braveKey, accept: 'application/json' } },
      );
      return (data.web?.results ?? [])
        .filter((r) => /(^|\.)linkedin\.com\//i.test(r.url))
        .map((r) => ({ externalId: `li-search:${shortHash(r.url)}`, url: r.url, payload: r, target: t }));
    });
  },
  normalize(raw): NormalizedItem[] {
    const r = raw.payload as BraveResult;
    const url = new URL(r.url);
    const path = url.pathname;
    const sourceType = path.startsWith('/pulse/') ? 'linkedin_article' : 'linkedin_post';
    // LinkedIn post titles in search results look like "Jane Doe on LinkedIn: We're hiring ..."
    const m = /^(.+?) on LinkedIn:\s*(.*)$/i.exec(r.title);
    return [{
      kind: 'activity', externalId: raw.externalId, companyId: raw.target?.companyId, sourceType, url: r.url,
      title: m ? m[2] : r.title, content: r.description ?? null, author: m ? m[1] : null,
      publishedAt: r.page_age ? new Date(r.page_age) : null,
    }];
  },
};
