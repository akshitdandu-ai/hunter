import { sql, type Sql } from '../db';
import type { NormalizedItem } from '../connectors/types';
import { jobAnalysisSchema, type JobAnalysis } from '../ai/schemas';
import { jobDedupeKey } from '../ingestion/dedupe';
import { parseLocation } from '../ingestion/location';
import { assessRoleHeuristic } from '../scoring/role';
import type { RoleAssessment } from '../scoring/types';
import { normalizeTitle, sha256, truncate } from '../lib/text';
import { phraseRegex } from '../scoring/role';
import { BatchBudget, runAi } from './ai';
import { getSettings } from './settings';
import { z } from 'zod';

type JobItem = Extract<NormalizedItem, { kind: 'job' }>;

export interface UpsertJobResult { id: string; inserted: boolean; duplicateOf: string | null; contentChanged: boolean }

/** Inserts or refreshes a job. Cross-board duplicates (same company + normalised title + location bucket) point at the earliest listing. */
export async function upsertJob(item: JobItem, companyId: string, sourceKey: string, db: Sql = sql()): Promise<UpsertJobResult> {
  const settings = await getSettings();
  const [co] = await db`select hq_country from companies where id = ${companyId}`;
  const loc = parseLocation(item.locationRaw, item.isRemote, settings.targeting, co?.hq_country);
  const dedupe = jobDedupeKey(companyId, item.title, loc.bucket);
  const hash = sha256(`${item.title}|${item.description ?? ''}|${item.locationRaw ?? ''}`);
  const now = new Date();
  const posted = item.postedAt && item.postedAt <= now ? item.postedAt : item.postedAt ? now : null;

  const [existing] = await db`select id, content_hash, duplicate_of, dedupe_key from jobs where source_key = ${sourceKey} and external_id = ${item.externalId}`;
  if (existing) {
    const changed = existing.content_hash !== hash;
    await db`update jobs set last_seen_at = now(), status = 'open', closed_at = null, url = ${item.url}, apply_url = ${item.applyUrl ?? item.url},
      description = ${item.description}, location_raw = ${item.locationRaw}, locations = ${loc.locations}, is_remote = ${loc.isRemote}, department = ${item.department ?? null}, employment_type = ${item.employmentType ?? null},
      posted_at = coalesce(${posted}, posted_at), content_hash = ${hash}, title = ${item.title}, normalized_title = ${normalizeTitle(item.title)}, dedupe_key = ${dedupe}
      ${changed ? db`, analysis = null, analysis_source = null, score = null` : db``} where id = ${existing.id}`;
    await db`insert into job_sightings (job_id, source_key, external_id, url) values (${existing.duplicate_of ?? existing.id}, ${sourceKey}, ${item.externalId}, ${item.url}) on conflict (job_id, source_key, external_id) do update set seen_at = now(), url = excluded.url`;
    return { id: existing.id, inserted: false, duplicateOf: existing.duplicate_of, contentChanged: changed };
  }

  // Look for a primary listing of the same role elsewhere.
  const [primary] = await db`select id from jobs where company_id = ${companyId} and dedupe_key = ${dedupe} and duplicate_of is null and status = 'open' order by first_seen_at asc limit 1`;
  const [row] = await db`insert into jobs (company_id, source_key, external_id, title, normalized_title, description, location_raw, locations, is_remote, employment_type, department, url, apply_url, posted_at, dedupe_key, content_hash, duplicate_of)
    values (${companyId}, ${sourceKey}, ${item.externalId}, ${item.title}, ${normalizeTitle(item.title)}, ${item.description}, ${item.locationRaw}, ${loc.locations}, ${loc.isRemote}, ${item.employmentType ?? null}, ${item.department ?? null}, ${item.url}, ${item.applyUrl ?? item.url}, ${posted}, ${dedupe}, ${hash}, ${primary?.id ?? null})
    returning id`;
  await db`insert into job_sightings (job_id, source_key, external_id, url) values (${primary?.id ?? row.id}, ${sourceKey}, ${item.externalId}, ${item.url}) on conflict do nothing`;
  return { id: row.id, inserted: true, duplicateOf: primary?.id ?? null, contentChanged: true };
}

/**
 * Closes listings that disappeared from a board. Protective: if a board that normally has several open jobs suddenly returns none,
 * we assume an API glitch and close nothing.
 */
export async function closeMissingJobs(companyId: string, sourceKey: string, seenExternalIds: string[], db: Sql = sql()): Promise<{ closed: number; skipped: boolean }> {
  const prefix = sourceKey === 'careers_page' ? 'careers:' : '';
  const [{ open }] = await db`select count(*)::int as open from jobs where company_id = ${companyId} and source_key = ${sourceKey} and status = 'open'`;
  if (seenExternalIds.length === 0 && open > 3) return { closed: 0, skipped: true };
  void prefix;
  const r = await db`update jobs set status = 'closed', closed_at = now() where company_id = ${companyId} and source_key = ${sourceKey} and status = 'open' and not (external_id = any(${seenExternalIds}))`;
  return { closed: r.count, skipped: false };
}

// ───────────────────────── analysis ─────────────────────────

function mergeAiAssessment(base: RoleAssessment, ai: JobAnalysis): RoleAssessment {
  const juniorByAi = ai.is_junior_execution || ai.seniority === 'junior' || ai.seniority === 'intern';
  const outOfScope = base.domain !== 'gtm' && ai.gtm_scope < 0.25;
  const excluded = (base.excluded && base.exclusionReason?.startsWith('Junior / execution title')) || outOfScope ? true : juniorByAi;
  return {
    ...base, source: 'ai', seniority: ai.seniority === 'unknown' ? base.seniority : ai.seniority,
    excluded: excluded || base.excluded,
    exclusionReason: base.excluded ? base.exclusionReason : outOfScope ? 'Outside GTM scope (assessed from the description).' : juniorByAi ? 'Assessed as a junior / execution role from the description.' : null,
    cues: { ownership: ai.ownership, gtm: ai.gtm_scope, building: ai.building, founderFacing: ai.founder_facing, junior: juniorByAi ? 1 : base.cues.junior },
    minYears: ai.min_years ?? base.minYears, confidence: Math.min(0.95, Math.max(ai.confidence, 0.3)),
    reasons: [ai.why_fits, ...base.reasons].filter(Boolean), concerns: [...new Set([...ai.concerns, ...base.concerns])], skills: ai.skills.length ? ai.skills : base.skills,
    summary: ai.summary, whyFits: ai.why_fits, recommendedAction: ai.recommended_action,
  };
}

export function recommendedActionFor(a: RoleAssessment, score?: number | null): string {
  if (a.excluded) return 'Skip — below the target level.';
  if (score !== undefined && score !== null) {
    if (score >= 80) return 'Apply, and also message the hiring manager or a founder this week.';
    if (score >= 70) return 'Worth pursuing: shortlist it and look for a contact.';
    if (score >= 60) return 'Monitor; revisit if the company shows more signals.';
    return 'Low priority.';
  }
  return 'Review the description.';
}

export async function analyzeJob(jobId: string, opts: { batch?: BatchBudget; force?: boolean } = {}, db: Sql = sql()): Promise<RoleAssessment | null> {
  const [j] = await db`select j.*, c.name as company_name, c.description as company_description from jobs j join companies c on c.id = j.company_id where j.id = ${jobId}`;
  if (!j) return null;
  if (j.analysis && !opts.force) return j.analysis as RoleAssessment;
  const settings = await getSettings();
  const base = assessRoleHeuristic({ title: j.title, description: j.description, department: j.department }, settings.targeting, settings.profile);
  let assessment = base;
  let analysisId: string | null = null;

  const worthAi = settings.ai.useAiForJobs && !base.excluded && base.hasDescription && j.duplicate_of === null;
  if (worthAi) {
    const res = await runAi({
      task: 'analyze_job', targetType: 'job', targetId: jobId, schema: jobAnalysisSchema as z.ZodType<JobAnalysis>, tier: 'fast', maxTokens: 1200, batch: opts.batch,
      user: `Candidate profile:\n${settings.profile.summary}\nKey experience: ${settings.profile.experience.join('; ')}\n\nCompany: ${j.company_name}\nTitle: ${j.title}\nLocation: ${j.location_raw ?? 'n/a'}\n\nJob description:\n${truncate(j.description, 5000)}`,
      fallback: () => ({
        seniority: base.seniority, is_junior_execution: base.excluded, ownership: base.cues.ownership, gtm_scope: base.cues.gtm, building: base.cues.building, founder_facing: base.cues.founderFacing,
        min_years: base.minYears, summary: '', why_fits: '', concerns: base.concerns, skills: base.skills, recommended_action: '', confidence: base.confidence,
      }),
    });
    if (res.source === 'ai') { assessment = mergeAiAssessment(base, res.output); analysisId = res.analysisId; }
  }

  const summary = assessment.summary || truncate((j.description ?? '').replace(/\s+/g, ' '), 300) || null;
  const whyFits = assessment.whyFits || assessment.reasons.slice(0, 3).join(' ');
  await db`update jobs set role_tier = ${assessment.tier}, seniority = ${assessment.seniority}, excluded = ${assessment.excluded}, exclusion_reason = ${assessment.exclusionReason},
    ai_summary = ${summary}, relevant_skills = ${assessment.skills}, why_fits = ${whyFits || null}, concerns = ${assessment.concerns},
    recommended_action = ${assessment.recommendedAction ?? recommendedActionFor(assessment)}, analysis = ${db.json({ ...assessment, analysisId } as never)}, analysis_source = ${assessment.source} where id = ${jobId}`;
  return assessment;
}

// ───────────────────────── listing ─────────────────────────

export interface JobFilters {
  q?: string; view?: 'all' | 'new' | 'saved' | 'applied' | 'contact' | 'rejected'; companyId?: string; stage?: string[]; category?: string; location?: string; seniority?: string[];
  source?: string; minScore?: number; postedWithinDays?: number; includeFiltered?: boolean; sort?: 'score' | 'posted' | 'company'; limit?: number; offset?: number; status?: string;
}

export async function listJobs(f: JobFilters = {}, db: Sql = sql()) {
  const limit = Math.min(f.limit ?? 50, 200);
  const w = [db`j.duplicate_of is null`, db`c.tracking_status not in ('rejected','archived')`];
  if (!f.includeFiltered) w.push(db`not j.excluded`);
  if (f.status !== 'any') w.push(db`j.status = ${f.status ?? 'open'}`);
  if (f.view === 'new') w.push(db`j.user_status = 'new' and j.first_seen_at >= now() - interval '7 days'`);
  else if (f.view === 'saved') w.push(db`j.user_status = 'saved'`);
  else if (f.view === 'applied') w.push(db`j.user_status = 'applied'`);
  else if (f.view === 'contact') w.push(db`j.user_status = 'contact_hiring_manager'`);
  else if (f.view === 'rejected') w.push(db`j.user_status in ('rejected','dismissed')`);
  else w.push(db`j.user_status not in ('rejected','dismissed')`);
  if (f.q) w.push(db`j.search @@ websearch_to_tsquery('english', ${f.q})`);
  if (f.companyId) w.push(db`j.company_id = ${f.companyId}`);
  if (f.stage?.length) w.push(db`c.stage = any(${f.stage})`);
  if (f.seniority?.length) w.push(db`j.seniority = any(${f.seniority})`);
  if (f.source) w.push(db`j.source_key = ${f.source}`);
  if (f.minScore !== undefined) w.push(db`j.score >= ${f.minScore}`);
  if (f.location) w.push(db`(j.location_raw ilike ${'%' + f.location + '%'} or ${f.location} = any(j.locations) or (${f.location.toLowerCase() === 'remote'} and j.is_remote))`);
  if (f.postedWithinDays) w.push(db`coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => ${f.postedWithinDays})`);
  if (f.category) w.push(db`exists (select 1 from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id and (k.id::text = ${f.category} or k.slug = ${f.category}))`);
  const where = w.reduce((a, b) => db`${a} and ${b}`);
  const order = f.sort === 'posted' ? db`coalesce(j.posted_at, j.first_seen_at) desc` : f.sort === 'company' ? db`c.name asc, j.score desc nulls last` : db`j.score desc nulls last, coalesce(j.posted_at, j.first_seen_at) desc`;
  const rows = await db`
    select j.id, j.title, j.company_id, c.name as company_name, c.stage as company_stage, c.fit_score as company_fit, j.location_raw, j.is_remote, j.url, j.posted_at, j.first_seen_at, j.source_key, j.seniority, j.role_tier,
      j.excluded, j.exclusion_reason, j.score, j.user_status, j.status, j.ai_summary, j.why_fits, j.concerns, j.recommended_action, j.relevant_skills, j.analysis_source,
      (select count(distinct source_key)::int from job_sightings s where s.job_id = j.id) as source_count,
      coalesce((select json_agg(k.name) from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id), '[]') as industries
    from jobs j join companies c on c.id = j.company_id where ${where} order by ${order} limit ${limit} offset ${f.offset ?? 0}`;
  const [{ n }] = await db`select count(*)::int as n from jobs j join companies c on c.id = j.company_id where ${where}`;
  return { rows, total: n as number };
}

export async function getJob(id: string, db: Sql = sql()) {
  const [j] = await db`select j.*, c.name as company_name, c.website as company_website, c.stage as company_stage, c.fit_score as company_fit, c.description as company_description, c.hq_city as company_city from jobs j join companies c on c.id = j.company_id where j.id = ${id}`;
  if (!j) return null;
  const sightings = await db`select source_key, url, seen_at from job_sightings where job_id = ${id} order by seen_at`;
  const [opp] = await db`select o.id, o.score, o.band, o.confidence, o.confidence_level, o.status, (select breakdown from opportunity_scores s where s.opportunity_id = o.id order by computed_at desc limit 1) as breakdown from opportunities o where o.job_id = ${id}`;
  const dupes = await db`select id, source_key, url, title from jobs where duplicate_of = ${id}`;
  return { ...j, sightings, opportunity: opp ?? null, duplicates: dupes };
}

export async function setJobStatus(id: string, userStatus: string, db: Sql = sql()) {
  const [r] = await db`update jobs set user_status = ${userStatus} where id = ${id} returning id, user_status`;
  // Keep the linked opportunity in sync with the user's decision.
  const oppStatus = userStatus === 'new' ? 'new' : userStatus === 'saved' ? 'saved' : userStatus === 'rejected' || userStatus === 'dismissed' ? 'dismissed' : userStatus === 'applied' || userStatus === 'contact_hiring_manager' ? 'contacted' : null;
  if (oppStatus) await db`update opportunities set status = ${oppStatus} where job_id = ${id}`;
  return r ?? null;
}

export async function isRelevantTitle(title: string): Promise<boolean> {
  const s = await getSettings();
  const t = normalizeTitle(title).replace(/'/g, '');
  const all = [...s.targeting.roleTiers.tier1, ...s.targeting.roleTiers.tier2, ...s.targeting.roleTiers.tier3];
  return all.some((p) => phraseRegex(p).test(t));
}
