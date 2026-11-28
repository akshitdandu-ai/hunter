import type { Connector, NormalizedItem } from './types';

interface YcCompany { name: string; slug?: string; website?: string; one_liner?: string; long_description?: string; team_size?: number; industry?: string; subindustry?: string; tags?: string[]; all_locations?: string; batch?: string; status?: string; stage?: string; url?: string; launched_at?: number; regions?: string[] }

const SECTOR_RE = /b2b|saas|enterprise|marketing|sales|analytics|ai|machine learning|e-?commerce|retail|consumer|fintech|supply chain|logistics|hr|productivity|developer/i;

/**
 * YC company directory via the community-maintained yc-oss mirror (https://github.com/yc-oss/api). Used for DISCOVERY only:
 * India-located, active YC companies in relevant sectors go to the review queue. YC's own Work-at-a-Startup job board requires a login
 * and is therefore listed as restricted.
 */
export const ycDirectory: Connector = {
  key: 'yc_directory', name: 'YC company directory (community mirror)', group: 'discovery', kind: 'feed', needsTargets: false, targetSource: 'none', defaultIntervalMinutes: 10080,
  defaultConfig: { url: 'https://yc-oss.github.io/api/companies/all.json', batches: [] as string[], maxResults: 80 },
  description: 'India-located, active YC companies in relevant sectors → discovery review queue. Uses an unofficial community mirror of the public YC directory.',
  notes: 'Unofficial mirror; its availability and freshness are not guaranteed. Not reachable from the build environment, so untested live (parser is tested on a fixture of the documented shape).',
  async fetch(ctx) {
    const url = String(ctx.config.url ?? 'https://yc-oss.github.io/api/companies/all.json');
    const data = await ctx.http.getJson<YcCompany[]>(url, { maxBytes: 40_000_000 }); // the live file is ~11 MB
    if (!Array.isArray(data)) throw new Error('unexpected YC mirror response shape');
    const batches = (ctx.config.batches as string[] | undefined) ?? [];
    const max = Number(ctx.config.maxResults ?? 80);
    const keep = data
      .filter((c) => c.status === 'Active' && /india|bengaluru|bangalore|mumbai|delhi|gurgaon|gurugram|pune|hyderabad|chennai/i.test(`${c.all_locations ?? ''} ${(c.regions ?? []).join(' ')}`))
      .filter((c) => SECTOR_RE.test(`${c.industry ?? ''} ${c.subindustry ?? ''} ${(c.tags ?? []).join(' ')}`))
      .filter((c) => !batches.length || batches.includes(c.batch ?? ''))
      .sort((a, b) => (b.launched_at ?? 0) - (a.launched_at ?? 0))
      .slice(0, max);
    return { items: keep.map((c) => ({ externalId: `yc:${c.slug ?? c.name}`, url: c.url ?? c.website ?? `https://www.ycombinator.com/companies/${c.slug}`, payload: c })), errors: [], targetsAttempted: 1 };
  },
  normalize(raw): NormalizedItem[] {
    const c = raw.payload as YcCompany;
    return [{
      kind: 'company_lead', name: c.name, website: c.website ?? null, description: c.long_description ?? c.one_liner ?? null,
      location: c.all_locations ?? null, stageHint: 'seed', sectors: [c.industry, c.subindustry, ...(c.tags ?? [])].filter(Boolean) as string[],
      reason: `YC ${c.batch ?? ''} company in India (${[c.industry, c.subindustry].filter(Boolean).join(' / ')})`.replace('  ', ' '), sourceUrl: raw.url,
    }];
  },
};
