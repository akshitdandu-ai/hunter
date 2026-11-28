import type postgres from 'postgres';
import { sql, type Sql } from '../db';
import { BAND_LABEL, EVIDENCE_LABEL, SIGNAL_BY_TYPE, bandFor, type EvidenceLevel } from '../domain';
import { proactiveNarrativeSchema } from '../ai/schemas';
import { templateNarrative } from '../ai/outreach';
import { parseLocation } from '../ingestion/location';
import { alignProfile, assessStability, scoreCompanyFit, type CompanyFitInput } from '../scoring/company';
import { classifyProactiveEvidence } from '../scoring/evidence';
import { scoreOpportunity } from '../scoring/opportunity';
import { assessRoleHeuristic } from '../scoring/role';
import type { RoleAssessment, ScoreResult, SignalInput } from '../scoring/types';
import { SCORING_MODEL_VERSION } from '../scoring/types';
import { createLogger } from '../lib/logger';
import { BatchBudget, runAi } from './ai';
import { analyzeJob, recommendedActionFor } from './job';
import { getSettings } from './settings';
import { recordSignal, signalsForCompany } from './signal';

const log = createLogger('opportunity');
const TRACKED = ['watchlist', 'tracking', 'priority'];

interface Ctx {
  company: Record<string, any>;
  categories: { name: string; tier: 'primary' | 'secondary' }[];
  funding: { round: string; announcedOn: Date | null; investors: string[]; verified: boolean }[];
  signals: (SignalInput & { id: string; sourceUrl: string | null; origin: string })[];
  openRoleCount: number;
  contacts: Record<string, any>[];
}

async function loadCtx(db: Sql, companyId: string, windowDays: number): Promise<Ctx | null> {
  const [company] = await db`select * from companies where id = ${companyId}`;
  if (!company) return null;
  const [categories, funding, signals, [{ n }], contacts] = await Promise.all([
    db`select k.name, k.tier from company_category_links l join categories k on k.id = l.category_id where l.company_id = ${companyId}`,
    db`select round, announced_on, investors, verified from company_funding where company_id = ${companyId}`,
    signalsForCompany(companyId, Math.max(windowDays, 365), db),
    db`select count(*)::int as n from jobs where company_id = ${companyId} and status = 'open' and duplicate_of is null and not excluded`,
    db`select * from contacts where company_id = ${companyId}`,
  ]);
  return {
    company, categories: categories as never, signals,
    funding: funding.map((f) => ({ round: f.round, announcedOn: f.announced_on, investors: f.investors, verified: f.verified })),
    openRoleCount: n as number, contacts,
  };
}

const fitInput = (c: Ctx, stabilityScore: number | null): CompanyFitInput => ({
  stage: c.company.stage, categories: c.categories,
  text: [c.company.description, c.company.product_description, c.company.positioning, c.company.target_customers].filter(Boolean).join(' '),
  funding: c.funding, investors: c.funding.flatMap((f) => f.investors), employeeCount: c.company.employee_count, hqCountry: c.company.hq_country, status: c.company.status,
  signals: c.signals, stabilityScore,
});

/** Pure-ish helper also used for discovery's initial fit. */
export async function computeCompanyScores(companyId: string, db: Sql = sql()) {
  const s = await getSettings();
  const ctx = await loadCtx(db, companyId, s.scoring.signalWindowDays);
  if (!ctx) return null;
  const stab = assessStability({ stage: ctx.company.stage, status: ctx.company.status, funding: ctx.funding, signals: ctx.signals, openRoleCount: ctx.openRoleCount });
  const fit = scoreCompanyFit(fitInput(ctx, stab.score), s.targeting, s.profile);
  await db`update companies set stability_score = ${stab.score}, stability_assessment = ${stab.assessment}, fit_score = ${Math.round(fit.ratio * 100)}, fit_confidence = ${fit.confidence},
    fit_breakdown = ${db.json({ factors: fit.factors.map((f) => ({ label: f.label, points: Math.round(f.points * 10) / 10, max: f.max, note: f.note, unknown: !!f.unknown })), unknown: fit.unknown, summary: fit.summary, stability: stab.factors } as never)} where id = ${companyId}`;
  return { ctx, stab, fit };
}

const GTM_LEADER_ROLES = new Set(['head_gtm', 'head_growth', 'commercial_lead']);
const CONTACT_PRIORITY: Record<string, number> = { hiring_manager: 9, head_gtm: 8, head_growth: 8, founder: 7, ceo: 7, commercial_lead: 6, chief_of_staff: 6, coo: 5, bu_lead: 5, head_marketing: 4, recruiter: 3, other: 1 };

export function pickContact(contacts: Record<string, any>[], evidence: EvidenceLevel | null): Record<string, any> | null {
  if (!contacts.length) return null;
  const score = (c: Record<string, any>) => {
    let p = CONTACT_PRIORITY[c.role_category] ?? 1;
    // For proactive outreach without a role, founders/CEO are the right door; for open roles, the hiring manager or functional head is.
    if (evidence && evidence !== 'confirmed_open_role' && (c.role_category === 'founder' || c.role_category === 'ceo')) p += 3;
    if (c.outreach_status !== 'not_contacted') p -= 2;
    return p + (c.confidence ?? 0.5);
  };
  return [...contacts].sort((a, b) => score(b) - score(a))[0];
}

const labelFor = (type: string) => SIGNAL_BY_TYPE[type]?.label ?? type;

async function upsertOpportunity(db: Sql, o: {
  companyId: string; jobId: string | null; kind: 'formal_job' | 'proactive'; title: string; why: string | null; approach: string | null; action: string | null;
  result: ScoreResult; contactId: string | null; signalIds: string[]; lastSignalAt: Date | null;
}) {
  const r = o.result;
  const where = o.kind === 'formal_job' ? db`job_id = ${o.jobId}` : db`company_id = ${o.companyId} and kind = 'proactive'`;
  const [existing] = await db`select id, status from opportunities where ${where}`;
  let id: string;
  if (existing) {
    id = existing.id;
    await db`update opportunities set title = ${o.title}, evidence_level = ${r.evidenceLevel}, score = ${r.score}, band = ${r.band}, confidence = ${r.confidence}, confidence_level = ${r.confidenceLevel},
      why_interesting = coalesce(${o.why}, why_interesting), suggested_approach = coalesce(${o.approach}, suggested_approach), suggested_action = ${o.action}, recommended_contact_id = ${o.contactId},
      last_signal_at = ${o.lastSignalAt}, last_scored_at = now() where id = ${id}`;
  } else {
    const [row] = await db`insert into opportunities (company_id, job_id, kind, evidence_level, title, why_interesting, suggested_approach, suggested_action, score, band, confidence, confidence_level, recommended_contact_id, last_signal_at)
      values (${o.companyId}, ${o.jobId}, ${o.kind}, ${r.evidenceLevel}, ${o.title}, ${o.why}, ${o.approach}, ${o.action}, ${r.score}, ${r.band}, ${r.confidence}, ${r.confidenceLevel}, ${o.contactId}, ${o.lastSignalAt}) returning id`;
    id = row.id;
  }
  await db`delete from opportunity_signals where opportunity_id = ${id}`;
  for (const sid of o.signalIds) await db`insert into opportunity_signals (opportunity_id, signal_id) values (${id}, ${sid}) on conflict do nothing`;
  const [last] = await db`select score, model_version from opportunity_scores where opportunity_id = ${id} order by computed_at desc limit 1`;
  if (!last || last.score !== r.score || last.model_version !== r.modelVersion) {
    await db`insert into opportunity_scores (opportunity_id, score, breakdown, weights, model_version) values (${id}, ${r.score}, ${db.json({ components: r.components, adjustments: r.adjustments, cap: r.cap, confidence: r.confidence, evidenceLevel: r.evidenceLevel, rawTotal: r.rawTotal } as never)}, ${db.json(r.weights as never)}, ${r.modelVersion})`;
  }
  return id;
}

async function deleteIfUntouched(db: Sql, where: postgres.PendingQuery<postgres.Row[]>) {
  await db`delete from opportunities where ${where} and status = 'new'`;
}

export interface RefreshResult { fit: number; stability: number; formal: number; proactive: boolean }

/**
 * Recomputes everything derived for one company: stability, fit, job-derived signals, formal-job opportunities and the proactive opportunity.
 * Safe to call repeatedly; it is the "recalculate after new signals" step of the pipeline.
 */
export async function refreshCompany(companyId: string, opts: { batch?: BatchBudget; fitOnly?: boolean } = {}, db: Sql = sql()): Promise<RefreshResult | null> {
  const s = await getSettings();
  // Job-derived signals first so stability/fit see them.
  const rel = await syncJobSignals(companyId, db);
  const base = await computeCompanyScores(companyId, db);
  if (!base) return null;
  const { ctx, stab, fit } = base;
  const result: RefreshResult = { fit: Math.round(fit.ratio * 100), stability: stab.score, formal: 0, proactive: false };
  if (opts.fitOnly || !TRACKED.includes(ctx.company.tracking_status)) return result;

  const companyForScore = { ...fit, stabilityScore: stab.score, hqCountry: ctx.company.hq_country as string | null };
  const companyText = fitInput(ctx, stab.score).text;
  const windowed = ctx.signals.filter((x) => +new Date(x.occurredAt) >= Date.now() - s.scoring.signalWindowDays * 86_400_000);
  const jobs = await db`select * from jobs where company_id = ${companyId} and status = 'open' and duplicate_of is null`;
  const noAi = new BatchBudget(0);

  for (const j of jobs) {
    let assessment = j.analysis as RoleAssessment | null;
    if (!assessment) assessment = (await analyzeJob(j.id, { batch: noAi }, db)) ?? assessRoleHeuristic({ title: j.title, description: j.description }, s.targeting, s.profile);
    const loc = parseLocation(j.location_raw, j.is_remote, s.targeting, ctx.company.hq_country);
    const res = scoreOpportunity({
      kind: 'formal_job', scoring: s.scoring, targeting: s.targeting, company: companyForScore,
      profile: alignProfile(`${j.title} ${j.description ?? ''}`, s.profile, { companyText, founderFacingCue: assessment.cues.founderFacing }),
      signals: windowed, // job-origin signals are also fed via `job`; signalRatio dedupes by type
      job: { assessment, postedAt: j.posted_at, firstSeenAt: j.first_seen_at, status: j.status, isDuplicate: false, location: { inTarget: loc.inTarget, remoteIndia: loc.remoteIndia, priority: loc.priority, label: loc.label } },
    });
    await db`update jobs set score = ${res.score}, score_breakdown = ${db.json({ components: res.components, adjustments: res.adjustments, cap: res.cap, confidence: res.confidence, band: res.band } as never)},
      recommended_action = ${assessment.recommendedAction && assessment.source === 'ai' ? assessment.recommendedAction : recommendedActionFor(assessment, res.score)} where id = ${j.id}`;
    if (assessment.excluded) { await deleteIfUntouched(db, db`job_id = ${j.id}`); continue; }
    const contact = pickContact(ctx.contacts, 'confirmed_open_role');
    const top = windowed.filter((x) => x.polarity === 'positive').sort((a, b) => b.strength * b.confidence - a.strength * a.confidence).slice(0, 2);
    await upsertOpportunity(db, {
      companyId, jobId: j.id, kind: 'formal_job', title: j.title,
      why: [assessment.reasons[0], top.length ? `Company signals: ${top.map((t) => labelFor(t.type).toLowerCase()).join(', ')}.` : null].filter(Boolean).join(' ') || null,
      approach: null, action: recommendedActionFor(assessment, res.score), result: res, contactId: contact?.id ?? null,
      signalIds: windowed.filter((x) => x.polarity === 'positive').map((x) => x.id), lastSignalAt: j.posted_at ?? j.first_seen_at,
    });
    result.formal++;
  }
  // Closed / duplicate jobs: their opportunity rows drop out of the radar.
  await db`update opportunities set score = 0, band = 'low' where kind = 'formal_job' and company_id = ${companyId} and job_id in (select id from jobs where company_id = ${companyId} and (status <> 'open' or duplicate_of is not null))`;

  // ── proactive ──
  const hasRelevantOpen = rel.relevantOpen > 0;
  const proactiveWhere = db`company_id = ${companyId} and kind = 'proactive'`;
  const positive = windowed.filter((x) => x.polarity === 'positive' && x.origin !== 'job');
  const ev = classifyProactiveEvidence(positive, s.scoring.signalWindowDays);
  if (hasRelevantOpen || !ev.level) { await deleteIfUntouched(db, proactiveWhere); return result; }

  const hasLeader = ctx.contacts.some((c) => GTM_LEADER_ROLES.has(c.role_category));
  const res = scoreOpportunity({
    kind: 'proactive', scoring: s.scoring, targeting: s.targeting, company: companyForScore, profile: alignProfile(`${companyText} ${positive.map((p) => p.summary).join(' ')}`, s.profile),
    signals: windowed, proactive: { evidenceLevel: ev.level, hasGtmLeader: hasLeader, evidenceReason: ev.reason },
  });
  if (res.score < s.scoring.proactiveMinScore) { await deleteIfUntouched(db, proactiveWhere); return result; }

  const [existing] = await db`select id, why_interesting from opportunities where ${proactiveWhere}`;
  const sigIds = positive.map((p) => p.id).sort();
  let regenerate = !existing;
  if (existing) {
    const linked = (await db`select signal_id from opportunity_signals where opportunity_id = ${existing.id}`).map((r) => r.signal_id as string).sort();
    regenerate = linked.join() !== sigIds.join() || !existing.why_interesting;
  }
  let narrative: { why_interesting: string; suggested_approach: string; suggested_action: string } | null = null;
  const sigForNarr = positive.sort((a, b) => b.strength * b.confidence - a.strength * a.confidence).slice(0, 5);
  if (regenerate) {
    const tmpl = templateNarrative(ctx.company.name, ev.level, sigForNarr.map((x) => ({ type: x.type, label: labelFor(x.type), summary: x.summary ?? '', occurredAt: x.occurredAt, confidence: x.confidence })), hasLeader);
    const ai = await runAi({
      task: 'proactive_narrative', targetType: 'opportunity', targetId: null, schema: proactiveNarrativeSchema, tier: 'fast', maxTokens: 700, batch: opts.batch,
      user: `Company: ${ctx.company.name} (${ctx.company.stage}, ${ctx.company.hq_city ?? 'location unknown'}). ${ctx.company.description ?? ''}\nEvidence level: ${EVIDENCE_LABEL[ev.level]} — ${ev.reason}\nGTM/growth leader visible: ${hasLeader ? 'yes' : 'no'}\nSignals:\n${sigForNarr.map((x) => `- ${labelFor(x.type)} (${new Date(x.occurredAt).toISOString().slice(0, 10)}, confidence ${Math.round(x.confidence * 100)}%): ${x.summary}`).join('\n')}\n\nCandidate: ${s.profile.summary}`,
      fallback: () => tmpl,
    });
    narrative = ai.output;
  }
  const contact = pickContact(ctx.contacts, ev.level);
  await upsertOpportunity(db, {
    companyId, jobId: null, kind: 'proactive', title: sigForNarr.slice(0, 2).map((x) => labelFor(x.type)).join(' + ') || 'Proactive opportunity',
    why: narrative?.why_interesting ?? null, approach: narrative?.suggested_approach ?? null, action: narrative?.suggested_action ?? 'Identify a contact and review a drafted message.',
    result: res, contactId: contact?.id ?? null, signalIds: sigIds, lastSignalAt: sigForNarr[0] ? new Date(sigForNarr[0].occurredAt) : null,
  });
  result.proactive = true;
  return result;
}

/** Keeps job-derived signals (open_gtm_role, multiple_commercial_roles) in sync with the company's real open listings. */
export async function syncJobSignals(companyId: string, db: Sql = sql()): Promise<{ relevantOpen: number }> {
  const s = await getSettings();
  const jobs = await db`select id, title, description, dedupe_key, posted_at, first_seen_at, url, analysis, excluded, role_tier from jobs where company_id = ${companyId} and status = 'open' and duplicate_of is null`;
  const relevant: Record<string, any>[] = [];
  for (const j of jobs) {
    let a = j.analysis as RoleAssessment | null;
    if (!a) a = assessRoleHeuristic({ title: j.title, description: j.description }, s.targeting, s.profile);
    if (!a.excluded && (a.tier || a.domain === 'gtm')) relevant.push({ ...j, a });
  }
  const keepIds: string[] = [];
  for (const j of relevant) {
    const strength = Math.round(55 + 45 * (j.a.tier === 1 ? 1 : j.a.tier === 2 ? 0.8 : j.a.tier === 3 ? 0.6 : 0.5));
    const r = await recordSignal(companyId, { type: 'open_gtm_role', strength, confidence: Math.min(0.95, j.a.confidence + 0.1), summary: `Open role: ${j.title}`, jobId: j.id, sourceUrl: j.url, occurredAt: new Date(j.posted_at ?? j.first_seen_at), origin: 'job', dedupeKey: `job:${j.dedupe_key}` }, db);
    if (r) keepIds.push(r.id);
  }
  if (relevant.length >= 3) {
    const r = await recordSignal(companyId, { type: 'multiple_commercial_roles', strength: 80, confidence: 0.85, summary: `${relevant.length} commercial/growth roles open: ${relevant.slice(0, 3).map((x) => x.title).join('; ')}`, sourceUrl: relevant[0].url, occurredAt: new Date(), origin: 'job', dedupeKey: 'job:multi' }, db);
    if (r) keepIds.push(r.id);
  }
  await db`delete from signals where company_id = ${companyId} and origin = 'job' and not (id = any(${keepIds}))`;
  return { relevantOpen: relevant.length };
}

export async function refreshAll(opts: { batch?: BatchBudget } = {}, db: Sql = sql()): Promise<{ companies: number; failures: number }> {
  const rows = await db`select id, tracking_status from companies where tracking_status not in ('rejected','archived')`;
  let failures = 0;
  for (const r of rows) {
    try { await refreshCompany(r.id, { batch: opts.batch, fitOnly: r.tracking_status === 'pending_review' }, db); }
    catch (e) { failures++; log.error('refreshCompany failed', { id: r.id, error: e instanceof Error ? e.message : String(e) }); }
  }
  return { companies: rows.length, failures };
}

// ───────────────────────── reads ─────────────────────────

export interface OppFilters { kind?: 'formal_job' | 'proactive'; status?: string; minScore?: number; companyId?: string; limit?: number; offset?: number; includeDismissed?: boolean; q?: string; evidence?: string }

export async function listOpportunities(f: OppFilters = {}, db: Sql = sql()) {
  const w = [db`c.tracking_status in ('watchlist','tracking','priority')`, db`(o.job_id is null or (j.status = 'open' and j.duplicate_of is null))`];
  if (f.kind) w.push(db`o.kind = ${f.kind}`);
  if (f.status) w.push(db`o.status = ${f.status}`);
  else if (!f.includeDismissed) w.push(db`o.status <> 'dismissed'`);
  if (f.minScore !== undefined) w.push(db`o.score >= ${f.minScore}`);
  if (f.companyId) w.push(db`o.company_id = ${f.companyId}`);
  if (f.evidence) w.push(db`o.evidence_level = ${f.evidence}`);
  if (f.q) w.push(db`o.search @@ websearch_to_tsquery('english', ${f.q})`);
  const where = w.reduce((a, b) => db`${a} and ${b}`);
  const rows = await db`
    select o.*, c.name as company_name, c.stage as company_stage, c.hq_city, c.fit_score as company_fit, j.title as job_title, j.location_raw, j.url as job_url, j.posted_at,
      coalesce((select json_agg(k.name) from company_category_links l join categories k on k.id = l.category_id where l.company_id = c.id), '[]') as industries,
      (select row_to_json(x) from (select s.signal_type, s.summary, s.occurred_at, s.source_url, s.confidence from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = o.id order by s.strength * s.confidence desc limit 1) x) as top_signal,
      (select row_to_json(x) from (select ct.id, ct.name, ct.title, ct.profile_url from contacts ct where ct.id = o.recommended_contact_id) x) as contact
    from opportunities o join companies c on c.id = o.company_id left join jobs j on j.id = o.job_id
    where ${where} order by o.score desc, o.last_signal_at desc nulls last limit ${Math.min(f.limit ?? 50, 200)} offset ${f.offset ?? 0}`;
  return rows;
}

export async function getOpportunity(id: string, db: Sql = sql()) {
  const [o] = await db`select o.*, c.name as company_name, c.stage as company_stage, c.hq_city, c.website, c.fit_score as company_fit, c.stability_score, c.stability_assessment, c.fit_breakdown from opportunities o join companies c on c.id = o.company_id where o.id = ${id}`;
  if (!o) return null;
  const [signals, scores, contacts, job, outreach] = await Promise.all([
    db`select s.* from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = ${id} order by s.occurred_at desc`,
    db`select score, breakdown, weights, model_version, computed_at from opportunity_scores where opportunity_id = ${id} order by computed_at desc limit 20`,
    db`select * from contacts where company_id = ${o.company_id} order by is_leadership desc, name`,
    o.job_id ? db`select id, title, url, location_raw, posted_at, description, ai_summary, why_fits, concerns, seniority from jobs where id = ${o.job_id}` : Promise.resolve([]),
    db`select * from outreach_messages where opportunity_id = ${id} order by created_at desc`,
  ]);
  return { ...o, band_label: BAND_LABEL[o.band as keyof typeof BAND_LABEL], evidence_label: EVIDENCE_LABEL[o.evidence_level as EvidenceLevel], signals, scores, latest: scores[0] ?? null, contacts, job: job[0] ?? null, outreach, model_version: SCORING_MODEL_VERSION };
}

export async function setOpportunityStatus(id: string, status: string, reason?: string, db: Sql = sql()) {
  const [r] = await db`update opportunities set status = ${status}, dismissed_reason = ${status === 'dismissed' ? reason ?? null : null} where id = ${id} returning id, job_id, status`;
  if (r?.job_id) {
    const js = status === 'saved' ? 'saved' : status === 'dismissed' ? 'dismissed' : status === 'contacted' ? 'contact_hiring_manager' : null;
    if (js) await db`update jobs set user_status = ${js} where id = ${r.job_id}`;
  }
  return r ?? null;
}

export { bandFor };
