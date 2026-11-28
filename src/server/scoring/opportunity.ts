import { SIGNAL_BY_TYPE, bandFor, type EvidenceLevel } from '../domain';
import type { ScoringSettings, Targeting } from '../settings-schema';
import type { CompanyFitResult, ProfileAlignment } from './company';
import { roleFactorRatios } from './role';
import { SCORING_MODEL_VERSION, type FactorLine, type RoleAssessment, type ScoreAdjustment, type ScoreComponent, type ScoreResult, type SignalInput } from './types';
import { ageDays, clamp } from '../lib/text';

export interface OpportunityInput {
  kind: 'formal_job' | 'proactive';
  now?: Date;
  scoring: ScoringSettings;
  targeting: Targeting;
  company: CompanyFitResult & { stabilityScore: number | null; hqCountry: string | null };
  profile: ProfileAlignment;
  signals: SignalInput[];
  job?: {
    assessment: RoleAssessment;
    postedAt: Date | string | null;
    firstSeenAt: Date | string;
    status: 'open' | 'closed' | 'stale';
    isDuplicate: boolean;
    location: { inTarget: boolean; remoteIndia: boolean; priority: number; label: string };
  };
  proactive?: { evidenceLevel: EvidenceLevel; hasGtmLeader: boolean; evidenceReason: string };
}

const DEFAULT_MAX = { role: 30, company: 25, signal: 20, timing: 15, profile: 10 } as const;

/** Effective weights, normalised so they always sum to 100 (user can set any relative weights). */
export function effectiveWeights(w: ScoringSettings['weights']) {
  const sum = w.role + w.company + w.signal + w.timing + w.profile || 1;
  const k = 100 / sum;
  return { role: w.role * k, company: w.company * k, signal: w.signal * k, timing: w.timing * k, profile: w.profile * k };
}

const decay = (age: number, halfLife: number) => Math.pow(0.5, Math.max(0, age) / halfLife);

/** Points from the signal set: strongest counts fully, second half, the rest a quarter. Returns 0..1 ratio of the component. */
export function signalRatio(signals: SignalInput[], extra: { type: string; strength: number; confidence: number }[] = []): { ratio: number; lines: FactorLine[] } {
  const all = [
    ...signals.filter((s) => s.polarity === 'positive').map((s) => ({ type: s.type, strength: s.strength, confidence: s.confidence, summary: s.summary })),
    ...extra.map((e) => ({ ...e, summary: undefined as string | undefined })),
  ];
  // one entry per signal type (best instance)
  const best = new Map<string, (typeof all)[number]>();
  for (const s of all) {
    const cur = best.get(s.type);
    if (!cur || s.strength * s.confidence > cur.strength * cur.confidence) best.set(s.type, s);
  }
  const pts = [...best.values()]
    .map((s) => ({ s, p: (SIGNAL_BY_TYPE[s.type]?.points ?? 4) * (s.strength / 100) * s.confidence }))
    .sort((a, b) => b.p - a.p);
  let total = 0;
  const lines: FactorLine[] = [];
  pts.forEach(({ s, p }, i) => {
    const w = i === 0 ? 1 : i === 1 ? 0.5 : 0.25;
    total += p * w;
    lines.push({ label: SIGNAL_BY_TYPE[s.type]?.label ?? s.type, points: p * w, note: `strength ${s.strength}, confidence ${Math.round(s.confidence * 100)}%${i > 0 ? ` (counted at ${w * 100}%)` : ''}` });
  });
  return { ratio: clamp(total / 17, 0, 1), lines };
}

export function scoreOpportunity(input: OpportunityInput): ScoreResult {
  const now = input.now ?? new Date();
  const w = effectiveWeights(input.scoring.weights);
  const components: ScoreComponent[] = [];
  const adjustments: ScoreAdjustment[] = [];
  const confParts: number[] = [];
  let cap: ScoreResult['cap'] = null;
  const setCap = (value: number, reason: string) => { if (!cap || value < cap.value) cap = { value, reason }; };
  const job = input.job;
  const posSignals = input.signals.filter((s) => s.polarity === 'positive');
  const negSignals = input.signals.filter((s) => s.polarity === 'negative');

  // ── 1. Role relevance ──
  let roleRatio = 0; let roleReason = ''; const roleFactors: FactorLine[] = [];
  if (job) {
    const f = roleFactorRatios(job.assessment);
    roleRatio = f.reduce((a, x) => a + x.ratio * x.max, 0) / 30;
    for (const x of f) roleFactors.push({ label: x.label, points: x.ratio * x.max * (w.role / 30), max: x.max * (w.role / 30), note: x.note });
    roleReason = job.assessment.reasons[0] ?? 'Assessed from title and description.';
    confParts.push(job.assessment.confidence);
  } else if (input.proactive) {
    const cap_ = { confirmed_open_role: 1, explicit_hiring_intent: 0.9, strong_inferred: 0.7, speculative: 0.45 }[input.proactive.evidenceLevel];
    const leaderPenalty = input.proactive.hasGtmLeader ? 0.8 : 1;
    roleRatio = cap_ * leaderPenalty;
    roleFactors.push({ label: 'Evidence of an ownership need', points: cap_ * w.role, max: w.role, note: input.proactive.evidenceReason });
    roleFactors.push({ label: input.proactive.hasGtmLeader ? 'A GTM/growth leader is already visible' : 'No visible GTM/growth leader', points: (leaderPenalty - 1) * cap_ * w.role, note: input.proactive.hasGtmLeader ? 'Lowers the chance of a net-new leadership role' : 'A leadership gap increases the chance a senior operator is needed (inferred)' });
    roleReason = `No formal listing: role fit is inferred from evidence level "${input.proactive.evidenceLevel.replace(/_/g, ' ')}", so it is capped.`;
    confParts.push(input.proactive.evidenceLevel === 'explicit_hiring_intent' ? 0.7 : input.proactive.evidenceLevel === 'strong_inferred' ? 0.55 : 0.4);
  }
  components.push({ key: 'role', label: 'Role relevance', points: roleRatio * w.role, max: w.role, reason: roleReason, factors: roleFactors });

  // ── 2. Company fit ──
  const cf = input.company;
  components.push({
    key: 'company', label: 'Company fit', points: cf.ratio * w.company, max: w.company, reason: cf.summary,
    factors: cf.factors.map((f) => ({ label: f.label, points: f.ratio * (f.max ?? 0) * (w.company / 25), max: (f.max ?? 0) * (w.company / 25), note: f.note })),
  });
  confParts.push(cf.confidence);

  // ── 3. Signal strength ──
  const extra = job && !job.assessment.excluded
    ? [{ type: 'open_gtm_role', strength: clamp(Math.round(roleRatio * 100), 30, 100), confidence: clamp(job.assessment.confidence + 0.1, 0.4, 1) }]
    : [];
  const sig = signalRatio(input.signals, extra);
  components.push({
    key: 'signal', label: 'Signal strength', points: sig.ratio * w.signal, max: w.signal,
    reason: sig.lines.length ? `Strongest: ${sig.lines[0].label}.` : 'No supporting signals detected.',
    factors: sig.lines.map((l) => ({ ...l, points: l.points / 17 * w.signal, max: undefined })),
  });
  if (posSignals.length) confParts.push(posSignals.reduce((a, s) => a + s.confidence, 0) / posSignals.length);

  // ── 4. Timing ──
  const timingLines: { label: string; ratio: number; note: string }[] = [];
  if (job) {
    const age = ageDays(job.postedAt ?? job.firstSeenAt, now);
    timingLines.push({ label: 'Fresh job listing', ratio: decay(age, 10), note: `${job.postedAt ? 'posted' : 'first seen'} ${Math.round(age)}d ago` });
  }
  for (const s of posSignals) {
    const age = ageDays(s.occurredAt, now);
    const def = SIGNAL_BY_TYPE[s.type];
    if (!def) continue;
    const hl = def.group === 'funding' ? 45 : def.group === 'leadership' ? 30 : def.group === 'growth' ? 21 : 14;
    const cap_ = def.group === 'funding' ? 0.85 : def.group === 'leadership' ? 0.7 : def.group === 'growth' ? 0.75 : 0.9;
    timingLines.push({ label: def.label, ratio: cap_ * decay(age, hl) * (0.5 + 0.5 * s.confidence), note: `${Math.round(age)}d ago` });
  }
  timingLines.sort((a, b) => b.ratio - a.ratio);
  const top = timingLines[0]?.ratio ?? 0;
  const second = timingLines[1]?.ratio ?? 0;
  const timingRatio = clamp(top + (second > 0.3 ? 0.08 : 0), 0, 1);
  components.push({
    key: 'timing', label: 'Timing', points: timingRatio * w.timing, max: w.timing,
    reason: timingLines[0] ? `${timingLines[0].label} (${timingLines[0].note}).` : 'Nothing recent.',
    factors: timingLines.slice(0, 4).map((t) => ({ label: t.label, points: t.ratio * w.timing, note: t.note })),
  });

  // ── 5. Profile alignment ──
  components.push({
    key: 'profile', label: 'Profile alignment', points: input.profile.ratio * w.profile, max: w.profile,
    reason: input.profile.matchedSkills.length ? `Matches ${input.profile.matchedSkills.length} of your skills.` : 'Limited overlap with your profile.',
    factors: input.profile.factors.map((f) => ({ label: f.label, points: f.ratio * (f.max ?? 0) * (w.profile / 10), max: (f.max ?? 0) * (w.profile / 10), note: f.note })),
  });
  confParts.push(input.profile.confidence);

  const rawTotal = components.reduce((a, c) => a + c.points, 0);

  // ── Negative adjustments ──
  const adj = (key: string, label: string, points: number, reason: string) => { if (points !== 0) adjustments.push({ key, label, points: Math.round(points * 10) / 10, reason }); };

  if (job) {
    const a = job.assessment;
    if (job.isDuplicate) { adj('duplicate', 'Duplicate listing', -100, 'Same role already listed elsewhere; the primary listing carries the score.'); setCap(0, 'Duplicate listing'); }
    if (job.status === 'closed') { adj('closed', 'Role closed', -100, 'The listing is no longer open.'); setCap(0, 'Listing closed'); }
    if (a.seniority === 'junior' || a.seniority === 'intern') { adj('junior', 'Junior role', -35, a.exclusionReason ?? 'Below minimum level.'); setCap(35, 'Junior / below minimum level'); }
    if (a.excluded) { setCap(40, a.exclusionReason ?? 'Excluded role type'); adj('excluded', 'Excluded role type', -20, a.exclusionReason ?? 'Title is on the exclusion list.'); }
    else if (a.seniority === 'senior_ic' || a.seniority === 'ic') adj('below_level', 'Below minimum level', a.seniority === 'ic' ? -18 : -10, 'Individual-contributor scope below GTM-Manager level.');
    if (!a.tier && a.domain !== 'gtm' && a.hasDescription && a.cues.gtm < 0.35 && !a.excluded) { setCap(60, 'Role scope is not clearly GTM'); adj('scope', 'Irrelevant role scope', -12, "Description doesn't show enough GTM, commercial or growth responsibility."); }
    const age = ageDays(job.postedAt ?? job.firstSeenAt, now);
    const stale = input.scoring.staleAfterDays;
    if (age > stale && job.status !== 'closed') adj('stale', 'Stale listing', -Math.min(15, ((age - stale) / 7) * 2), `Listing is ${Math.round(age)} days old (stale after ${stale}).`);
    if (!job.location.inTarget && !job.location.remoteIndia) { adj('location', 'Outside target geography', -25, `Location "${job.location.label}" is outside your target geography.`); setCap(55, 'Outside target geography'); }
  } else if (input.proactive) {
    const countryOk = !cf.hqCountry || input.targeting.countries.some((c) => c.toLowerCase() === cf.hqCountry!.toLowerCase());
    if (!countryOk) { adj('location', 'Outside target geography', -20, `Company HQ is in ${cf.hqCountry}.`); setCap(55, 'Outside target geography'); }
  }

  if (cf.stabilityScore !== null && cf.stabilityScore < 40) adj('unstable', 'Unstable company', -((40 - cf.stabilityScore) / 40) * 12, `Stability assessed at ${cf.stabilityScore}/100.`);
  for (const s of negSignals) {
    const def = SIGNAL_BY_TYPE[s.type]; if (!def) continue;
    const age = ageDays(s.occurredAt, now);
    if (age > 365) continue;
    const pts = Math.min(20, def.points * s.confidence * (s.strength / 100) * decay(age, 90) * 1.2);
    adj(`neg_${s.type}`, def.label, -pts, `${s.summary ?? def.label} — confidence ${Math.round(s.confidence * 100)}%, ${Math.round(age)}d ago. One signal does not disqualify a company.`);
    if (s.type === 'shutdown' && s.confidence >= 0.7) setCap(15, 'Company shutdown reported');
  }
  if (cf.ratio < 0.3) adj('poor_fit', 'Poor company fit', -6, 'Company fit is below 30%.');

  const confidence = clamp(confParts.reduce((a, b) => a + b, 0) / (confParts.length || 1) - (job?.assessment.hasDescription === false ? 0.05 : 0), 0.15, 0.95);
  if (confidence < 0.3) adj('low_confidence', 'Low confidence', -14, 'Too little reliable data to score with confidence.');
  else if (confidence < 0.45) adj('low_confidence', 'Low confidence', -8, 'Limited reliable data behind this score.');

  const total = rawTotal + adjustments.reduce((a, x) => a + x.points, 0);
  let score = clamp(Math.round(total), 0, 100);
  const capNow = cap as ScoreResult['cap'];
  if (capNow) score = Math.min(score, capNow.value);

  const evidenceLevel: EvidenceLevel = job ? 'confirmed_open_role' : (input.proactive?.evidenceLevel ?? 'speculative');
  return {
    score, band: bandFor(score), confidence: Math.round(confidence * 100) / 100,
    confidenceLevel: confidence >= 0.7 ? 'high' : confidence >= 0.45 ? 'medium' : 'low',
    evidenceLevel,
    components: components.map((c) => ({ ...c, points: Math.round(c.points * 10) / 10, max: Math.round(c.max * 10) / 10, factors: c.factors.map((f) => ({ ...f, points: Math.round(f.points * 10) / 10, max: f.max !== undefined ? Math.round(f.max * 10) / 10 : undefined })) })),
    adjustments, cap: capNow, weights: w, modelVersion: SCORING_MODEL_VERSION, rawTotal: Math.round(rawTotal * 10) / 10,
  };
}

export { DEFAULT_MAX };
