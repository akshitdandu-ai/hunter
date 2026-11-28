import type { Connector, ConnectorContext, ConnectorTarget, FetchError, FetchResult, NormalizedItem, RawItem } from './types';
import { decodeEntities, stripHtml } from '../lib/text';
import { HttpError } from './http';

/** Runs `fn` for every target; a failing target is recorded and never stops the others. */
export async function forEachTarget(ctx: ConnectorContext, fn: (t: ConnectorTarget) => Promise<RawItem[]>): Promise<FetchResult> {
  const items: RawItem[] = []; const errors: FetchError[] = [];
  const t0 = Date.now(); const budget = Number(ctx.config.maxRunMs ?? 600_000);
  for (const t of ctx.targets) {
    if (Date.now() - t0 > budget) { errors.push({ target: t.identifier, message: 'skipped: run time budget exhausted' }); continue; }
    try { items.push(...(await fn(t))); }
    catch (e) {
      const status = e instanceof HttpError ? e.status : null;
      errors.push({ target: t.identifier, message: e instanceof Error ? e.message : String(e), status, kind: e instanceof HttpError ? e.kind : undefined });
    }
  }
  return { items, errors, targetsAttempted: ctx.targets.length };
}

const toDate = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = typeof v === 'number' ? new Date(v) : new Date(String(v));
  return Number.isNaN(+d) ? null : d;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const remoteRe = /\bremote\b|work from home|wfh|anywhere/i;

// ───────────────────────── Greenhouse ─────────────────────────
// Public Job Board API: https://developers.greenhouse.io/job-board.html  (no auth, intended for programmatic access)
interface GhJob { id: number; title: string; updated_at?: string; first_published?: string; absolute_url: string; location?: { name?: string }; content?: string; departments?: { name: string }[] }

export const greenhouse: Connector = {
  key: 'greenhouse', name: 'Greenhouse job boards', group: 'jobs', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 300, minIntervalMs: 500,
  description: 'Public Greenhouse Job Board API (boards-api.greenhouse.io). One target per company board slug.',
  async fetch(ctx) {
    return forEachTarget(ctx, async (t) => {
      const data = await ctx.http.getJson<{ jobs?: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t.identifier)}/jobs?content=true`);
      return (data.jobs ?? []).map((j) => ({ externalId: `gh:${t.identifier}:${j.id}`, url: j.absolute_url, payload: j, target: t }));
    });
  },
  normalize(raw): NormalizedItem[] {
    const j = raw.payload as GhJob;
    const loc = j.location?.name ?? null;
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.title,
      description: j.content ? stripHtml(decodeEntities(j.content)) : null, locationRaw: loc, isRemote: remoteRe.test(loc ?? '') || remoteRe.test(j.title),
      department: j.departments?.[0]?.name ?? null, url: j.absolute_url, applyUrl: j.absolute_url, postedAt: toDate(j.first_published ?? j.updated_at),
    }];
  },
};

// ───────────────────────── Lever ─────────────────────────
// Public Postings API: https://github.com/lever/postings-api
interface LeverJob { id: string; text: string; hostedUrl: string; applyUrl?: string; createdAt?: number; descriptionPlain?: string; description?: string; additionalPlain?: string; lists?: { text: string; content: string }[]; workplaceType?: string; categories?: { location?: string; team?: string; commitment?: string; department?: string; allLocations?: string[] } }

export const lever: Connector = {
  key: 'lever', name: 'Lever job boards', group: 'jobs', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 300, minIntervalMs: 500,
  description: 'Public Lever Postings API (api.lever.co). One target per company site slug.',
  async fetch(ctx) {
    return forEachTarget(ctx, async (t) => {
      const data = await ctx.http.getJson<LeverJob[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(t.identifier)}?mode=json`);
      if (!Array.isArray(data)) throw new Error('unexpected Lever response shape');
      return data.map((j) => ({ externalId: `lever:${t.identifier}:${j.id}`, url: j.hostedUrl, payload: j, target: t }));
    });
  },
  normalize(raw): NormalizedItem[] {
    const j = raw.payload as LeverJob;
    const lists = (j.lists ?? []).map((l) => `${l.text}\n${stripHtml(l.content)}`).join('\n\n');
    const desc = [j.descriptionPlain ?? (j.description ? stripHtml(j.description) : ''), lists, j.additionalPlain ?? ''].filter(Boolean).join('\n\n') || null;
    const loc = j.categories?.allLocations?.join(' / ') ?? j.categories?.location ?? null;
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.text, description: desc, locationRaw: loc,
      isRemote: j.workplaceType === 'remote' || remoteRe.test(loc ?? ''), employmentType: j.categories?.commitment ?? null,
      department: j.categories?.team ?? j.categories?.department ?? null, url: j.hostedUrl, applyUrl: j.applyUrl ?? j.hostedUrl, postedAt: toDate(j.createdAt),
    }];
  },
};

// ───────────────────────── Ashby ─────────────────────────
// Public Job Postings API: https://developers.ashbyhq.com/docs/public-job-posting-api
interface AshbyJob { id: string; title: string; location?: string; department?: string; team?: string; isRemote?: boolean; isListed?: boolean; descriptionPlain?: string; descriptionHtml?: string; publishedAt?: string; jobUrl: string; applyUrl?: string; employmentType?: string; workplaceType?: string }

export const ashby: Connector = {
  key: 'ashby', name: 'Ashby job boards', group: 'jobs', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 300, minIntervalMs: 500,
  description: 'Public Ashby Job Postings API (api.ashbyhq.com). One target per job-board name.',
  async fetch(ctx) {
    return forEachTarget(ctx, async (t) => {
      const data = await ctx.http.getJson<{ jobs?: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t.identifier)}`);
      return (data.jobs ?? []).filter((j) => j.isListed !== false).map((j) => ({ externalId: `ashby:${t.identifier}:${j.id}`, url: j.jobUrl, payload: j, target: t }));
    });
  },
  normalize(raw): NormalizedItem[] {
    const j = raw.payload as AshbyJob;
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.title,
      description: j.descriptionPlain ?? (j.descriptionHtml ? stripHtml(j.descriptionHtml) : null), locationRaw: str(j.location),
      isRemote: !!j.isRemote || j.workplaceType === 'Remote', employmentType: str(j.employmentType), department: str(j.team) ?? str(j.department),
      url: j.jobUrl, applyUrl: j.applyUrl ?? j.jobUrl, postedAt: toDate(j.publishedAt),
    }];
  },
};

// ───────────────────────── Workable ─────────────────────────
// Public widget endpoint used by Workable's embeddable job widget.
interface WkJob { title: string; shortcode?: string; code?: string; employment_type?: string; telecommuting?: boolean; department?: string; url: string; shortlink?: string; application_url?: string; published_on?: string; created_at?: string; country?: string; city?: string; state?: string; description?: string }

export const workable: Connector = {
  key: 'workable', name: 'Workable job boards', group: 'jobs', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 360, minIntervalMs: 800,
  description: 'Public Workable widget endpoint (apply.workable.com/api/v1/widget). One target per account slug.',
  notes: 'Widget endpoint is publicly exposed but less formally documented than Greenhouse/Lever/Ashby.',
  async fetch(ctx) {
    return forEachTarget(ctx, async (t) => {
      const data = await ctx.http.getJson<{ jobs?: WkJob[] }>(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(t.identifier)}?details=true`);
      return (data.jobs ?? []).map((j) => ({ externalId: `workable:${t.identifier}:${j.shortcode ?? j.code ?? j.url}`, url: j.url, payload: j, target: t }));
    });
  },
  normalize(raw): NormalizedItem[] {
    const j = raw.payload as WkJob;
    const loc = [j.city, j.state, j.country].filter(Boolean).join(', ') || null;
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.title, description: j.description ? stripHtml(j.description) : null,
      locationRaw: loc, isRemote: !!j.telecommuting, employmentType: str(j.employment_type), department: str(j.department), url: j.url, applyUrl: j.application_url ?? j.url,
      postedAt: toDate(j.published_on ?? j.created_at),
    }];
  },
};

// ───────────────────────── SmartRecruiters ─────────────────────────
// Public Posting API: https://developers.smartrecruiters.com/docs/posting-api
interface SrListItem { id: string; name: string; releasedDate?: string; location?: { city?: string; country?: string; remote?: boolean; fullLocation?: string }; department?: { label?: string }; typeOfEmployment?: { label?: string } }
interface SrDetail extends SrListItem { postingUrl?: string; applyUrl?: string; jobAd?: { sections?: Record<string, { title?: string; text?: string }> } }

export const smartrecruiters: Connector = {
  key: 'smartrecruiters', name: 'SmartRecruiters job boards', group: 'jobs', kind: 'targeted', needsTargets: true, defaultIntervalMinutes: 360, minIntervalMs: 800,
  description: 'Public SmartRecruiters Posting API (api.smartrecruiters.com). One target per company identifier. Fetches details only for plausibly senior titles.',
  async fetch(ctx) {
    return forEachTarget(ctx, async (t) => {
      const list = await ctx.http.getJson<{ content?: SrListItem[] }>(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(t.identifier)}/postings?limit=100`);
      const out: RawItem[] = [];
      for (const j of list.content ?? []) {
        let detail: SrDetail = j;
        if (looksSenior(j.name)) {
          try { detail = await ctx.http.getJson<SrDetail>(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(t.identifier)}/postings/${j.id}`); } catch { /* keep list data */ }
        }
        out.push({ externalId: `sr:${t.identifier}:${j.id}`, url: detail.postingUrl ?? `https://jobs.smartrecruiters.com/${t.identifier}/${j.id}`, payload: detail, target: t });
      }
      return out;
    });
  },
  normalize(raw): NormalizedItem[] {
    const j = raw.payload as SrDetail;
    const sections = j.jobAd?.sections ? Object.values(j.jobAd.sections).map((s) => `${s.title ?? ''}\n${stripHtml(s.text ?? '')}`).join('\n\n').trim() : '';
    return [{
      kind: 'job', externalId: raw.externalId, companyId: raw.target?.companyId, title: j.name, description: sections || null,
      locationRaw: j.location?.fullLocation ?? ([j.location?.city, j.location?.country].filter(Boolean).join(', ') || null), isRemote: !!j.location?.remote,
      employmentType: j.typeOfEmployment?.label ?? null, department: j.department?.label ?? null, url: raw.url, applyUrl: j.applyUrl ?? raw.url, postedAt: toDate(j.releasedDate),
    }];
  },
};

function looksSenior(title: string) {
  return /\b(head|director|vp|vice president|lead|manager|chief|principal|founder|gtm|growth|commercial|strategy|partnership|business)\b/i.test(title) && !/\b(intern|trainee|sdr|bdr|telecall)/i.test(title);
}

// ───────────────────────── ATS detection ─────────────────────────

export interface AtsRef { sourceKey: 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters'; identifier: string }

const ATS_PATTERNS: [AtsRef['sourceKey'], RegExp][] = [
  ['greenhouse', /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([a-z0-9_-]+)/i],
  ['lever', /jobs\.(?:eu\.)?lever\.co\/([a-z0-9_-]+)/i],
  ['ashby', /jobs\.ashbyhq\.com\/([a-z0-9_.-]+)/i],
  ['workable', /apply\.workable\.com\/(?:api\/v\d\/widget\/accounts\/)?([a-z0-9_-]+)/i],
  ['smartrecruiters', /(?:careers|jobs)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/i],
];
const IGNORE_IDS = new Set(['embed', 'api', 'v1', 'v2', 'widget', 'accounts']);

export function detectAts(text: string): AtsRef | null {
  for (const [key, re] of ATS_PATTERNS) {
    const m = re.exec(text);
    if (m && !IGNORE_IDS.has(m[1].toLowerCase())) return { sourceKey: key, identifier: m[1] };
  }
  return null;
}
