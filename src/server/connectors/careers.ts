import type { Connector, NormalizedItem } from './types';
import { forEachTarget, detectAts } from './ats';
import { stripHtml } from '../lib/text';

interface JsonLdJob { title?: string; description?: string; datePosted?: string; url?: string; identifier?: { value?: string } | string; employmentType?: string | string[]; jobLocation?: unknown; jobLocationType?: string; hiringOrganization?: { name?: string } }

function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { out.push(JSON.parse(m[1].trim())); } catch { /* ignore malformed block */ }
  }
  return out;
}
function flatten(x: unknown): Record<string, unknown>[] {
  if (Array.isArray(x)) return x.flatMap(flatten);
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    return [o, ...(o['@graph'] ? flatten(o['@graph']) : [])];
  }
  return [];
}
const locText = (loc: unknown): string | null => {
  const arr = Array.isArray(loc) ? loc : loc ? [loc] : [];
  const parts = arr.map((l) => {
    const a = (l as { address?: Record<string, string> })?.address;
    return a ? [a.addressLocality, a.addressRegion, a.addressCountry].filter(Boolean).join(', ') : '';
  }).filter(Boolean);
  return parts.join(' / ') || null;
};

/**
 * Company career pages. Respects robots.txt. Does two things, both honest about limits:
 *  1. Detects which ATS the page embeds/links to and emits a source_hint, so the ATS connector (official API) takes over.
 *  2. Reads schema.org JobPosting JSON-LD if the page publishes it. Pages without either are reported, not guessed at.
 */
export const careersPage: Connector = {
  key: 'careers_page', name: 'Company career pages', group: 'company_site', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 720, minIntervalMs: 2000,
  description: 'Fetches each tracked company\'s careers URL (robots.txt respected), auto-detects Greenhouse/Lever/Ashby/Workable/SmartRecruiters, and reads schema.org JobPosting data when published.',
  notes: 'Pages that render jobs client-side with no ATS link or JSON-LD cannot be read; they are reported as "no structured data".',
  async fetch(ctx) {
    const res = await forEachTarget(ctx, async (t) => {
      const url = t.url ?? t.identifier;
      const { text, finalUrl } = await ctx.http.getText(url, { respectRobots: true, accept: 'text/html' });
      const raws: import('./types').RawItem[] = [];
      const ats = detectAts(text) ?? detectAts(finalUrl);
      if (ats && t.companyId) raws.push({ externalId: `hint:${t.companyId}:${ats.sourceKey}:${ats.identifier}`, url, type: 'hint', payload: { ats, companyId: t.companyId }, target: t });
      let found = 0;
      for (const o of flatten(jsonLdBlocks(text))) {
        const type = o['@type'];
        if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) {
          const j = o as unknown as JsonLdJob;
          if (!j.title) continue;
          found++;
          const id = typeof j.identifier === 'string' ? j.identifier : j.identifier?.value ?? j.url ?? j.title;
          raws.push({ externalId: `careers:${t.companyId}:${id}`, url: j.url ?? finalUrl, type: 'job', payload: j, target: t });
        }
      }
      if (!ats && !found) throw new Error('no ATS link or JobPosting structured data found on the page (client-rendered or unsupported)');
      return raws;
    });
    return res;
  },
  normalize(raw): NormalizedItem[] {
    if (raw.type === 'hint') {
      const p = raw.payload as { ats: { sourceKey: string; identifier: string }; companyId: string };
      return [{ kind: 'source_hint', companyId: p.companyId, sourceKey: p.ats.sourceKey, identifier: p.ats.identifier, url: raw.url }];
    }
    const j = raw.payload as JsonLdJob;
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.title!, description: j.description ? stripHtml(j.description) : null,
      locationRaw: locText(j.jobLocation), isRemote: j.jobLocationType === 'TELECOMMUTE', employmentType: Array.isArray(j.employmentType) ? j.employmentType.join(', ') : (j.employmentType ?? null),
      url: raw.url, applyUrl: raw.url, postedAt: j.datePosted ? new Date(j.datePosted) : null,
    }];
  },
};
