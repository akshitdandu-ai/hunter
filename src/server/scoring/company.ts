import type { Stage } from '../domain';
import { SIGNAL_BY_TYPE } from '../domain';
import type { Profile, Targeting } from '../settings-schema';
import type { FactorLine, SignalInput } from './types';
import { ageDays, clamp } from '../lib/text';

/** Investors treated as a credibility signal. This is an editable heuristic, not a claim about any company. */
export const CREDIBLE_INVESTORS = [
  'sequoia', 'peak xv', 'accel', 'elevation', 'lightspeed', 'matrix', 'z47', 'nexus', 'blume', 'stellaris', 'chiratae', 'kalaari',
  'y combinator', 'yc', 'bessemer', 'andreessen', 'a16z', 'general catalyst', 'tiger global', 'insight partners', '3one4', 'info edge',
  'prime venture', 'speciale invest', 'india quotient', 'antler', 'surge', 'together fund', 'endiya', 'venture catalysts', 'axilor',
  'ideaspring', 'firstcheque', 'omnivore', 'bertelsmann', 'qualcomm ventures', 'google', 'microsoft', 'sixth sense', 'rtp global', 'avataar',
  'rainmatter', 'inflexor', 'incubate fund', 'gradient', 'footprint', 'celesta', 'iron pillar', 'kae capital', 'mela ventures', 'jungle ventures',
];

export const isCredibleInvestor = (name: string) => CREDIBLE_INVESTORS.some((i) => name.toLowerCase().includes(i));

export interface CompanyFitInput {
  stage: Stage;
  categories: { name: string; tier: 'primary' | 'secondary' }[];
  text: string; // description + product description + positioning
  funding: { round: string; announcedOn: Date | string | null; investors: string[]; verified: boolean }[];
  investors: string[];
  employeeCount: number | null;
  hqCountry: string | null;
  status: string;
  signals: SignalInput[];
  stabilityScore: number | null;
  hasCustomerEvidence?: boolean;
}

export interface CompanyFitResult {
  ratio: number; // 0..1  (multiply by effective weight for points)
  confidence: number;
  factors: (FactorLine & { ratio: number; unknown?: boolean })[];
  unknown: string[];
  summary: string;
}

export function scoreCompanyFit(c: CompanyFitInput, targeting: Targeting, profile: Profile, now = new Date()): CompanyFitResult {
  const factors: CompanyFitResult['factors'] = [];
  const unknown: string[] = [];
  const add = (label: string, ratio: number, max: number, note: string, unk = false) => {
    factors.push({ label, ratio, points: ratio * max, max, note, unknown: unk });
    if (unk) unknown.push(label);
  };

  // Industry (6)
  if (c.categories.length) {
    const primary = c.categories.some((k) => k.tier === 'primary');
    add('Industry', primary ? 1 : 0.6, 6, `${c.categories.map((k) => k.name).join(', ')}${primary ? '' : ' (secondary category)'}`);
  } else add('Industry', 0.4, 6, 'No category assigned — neutral', true);

  // Stage (5)
  const preferred = targeting.preferredStages.includes(c.stage);
  const allowed = targeting.stages.includes(c.stage);
  if (c.stage === 'unknown') add('Stage', 0.5, 5, 'Stage unknown — neutral', true);
  else if (c.stage === 'bootstrapped') {
    const traction = c.hasCustomerEvidence || c.signals.some((s) => ['customer_win', 'growth_milestone'].includes(s.type));
    add('Stage', targeting.includeBootstrapped ? (traction ? 0.85 : 0.5) : 0.3, 5, traction ? 'Bootstrapped with traction evidence' : 'Bootstrapped, no public traction evidence yet');
  } else if (c.stage === 'public' || c.stage === 'acquired') add('Stage', 0.2, 5, `Stage: ${c.stage}`);
  else add('Stage', preferred ? 1 : allowed ? 0.7 : 0.35, 5, `Stage: ${c.stage.replace(/_/g, ' ')}${preferred ? ' (preferred)' : allowed ? '' : ' (outside preferred set)'}`);

  // Product relevance & market (4): overlap of company text with the profile's industries
  const text = c.text.toLowerCase();
  if (text.trim().length < 40) add('Product relevance', 0.5, 4, 'No product description — neutral', true);
  else {
    const hits = profile.industries.filter((k) => text.includes(k.toLowerCase())).length;
    add('Product relevance', clamp(0.35 + hits * 0.2, 0, 1), 4, hits ? `${hits} overlap(s) with your experience areas` : 'Little overlap with your listed experience areas');
  }

  // Credibility (4)
  const investorNames = [...new Set([...c.investors, ...c.funding.flatMap((f) => f.investors)])];
  const credible = investorNames.filter(isCredibleInvestor);
  const verifiedFunding = c.funding.some((f) => f.verified);
  if (credible.length) add('Credibility', 1, 4, `Backed by ${credible.slice(0, 3).join(', ')}${verifiedFunding ? '' : ' (not independently verified)'}`);
  else if (c.funding.length) add('Credibility', 0.6, 4, 'Funded; investors not on the credibility list');
  else if (c.stage === 'bootstrapped') add('Credibility', 0.5, 4, 'Bootstrapped — credibility depends on traction');
  else add('Credibility', 0.4, 4, 'No funding or investor data — neutral', true);

  // Traction (3)
  const trac = c.signals.filter((s) => s.polarity === 'positive' && ['customer_win', 'growth_milestone', 'partnership', 'market_expansion'].includes(s.type) && ageDays(s.occurredAt, now) < 365);
  if (trac.length) add('Traction', clamp(0.5 + trac.length * 0.2, 0, 1), 3, `${trac.length} traction signal(s) in the last 12 months`);
  else if (c.employeeCount) add('Traction', 0.55, 3, `~${c.employeeCount} employees (no growth data)`);
  else add('Traction', 0.5, 3, 'No traction data — neutral', true);

  // Stability (3)
  if (c.status === 'shut_down') add('Stability', 0, 3, 'Company has shut down');
  else if (c.stabilityScore === null) add('Stability', 0.6, 3, 'Not yet assessed — neutral', true);
  else add('Stability', c.stabilityScore / 100, 3, `Stability assessment ${c.stabilityScore}/100`);

  const total = factors.reduce((a, f) => a + f.points, 0);
  const max = factors.reduce((a, f) => a + (f.max ?? 0), 0);
  const confidence = clamp(0.9 - unknown.length * 0.12, 0.25, 0.9);
  const countryOk = !c.hqCountry || targeting.countries.some((x) => x.toLowerCase() === c.hqCountry!.toLowerCase());
  return {
    ratio: clamp((total / max) * (countryOk ? 1 : 0.6), 0, 1), confidence, factors, unknown,
    summary: `${Math.round((total / max) * 100)}% fit${unknown.length ? `; unknown: ${unknown.join(', ')}` : ''}${countryOk ? '' : '; HQ outside target country'}`,
  };
}

// ───────────────────────── stability ─────────────────────────

export interface StabilityInput {
  stage: Stage;
  status: string;
  funding: { announcedOn: Date | string | null }[];
  signals: SignalInput[];
  openRoleCount: number;
}
export interface StabilityResult { score: number; confidence: number; assessment: string; factors: FactorLine[] }

/** Evidence-based and explicitly inferred. With little data the score stays near neutral and confidence is low. */
export function assessStability(i: StabilityInput, now = new Date()): StabilityResult {
  if (i.status === 'shut_down') return { score: 0, confidence: 0.9, assessment: 'Company is recorded as shut down.', factors: [{ label: 'Status', points: -100, note: 'shut down' }] };
  const factors: FactorLine[] = [];
  let score = 55;
  let evidence = 0;

  const newest = i.funding.map((f) => (f.announcedOn ? ageDays(f.announcedOn, now) : Infinity)).sort((a, b) => a - b)[0];
  if (newest !== undefined && Number.isFinite(newest)) {
    evidence++;
    const pts = newest < 548 ? 18 : newest < 1095 ? 8 : 0;
    if (pts) { score += pts; factors.push({ label: 'Funding recency', points: pts, note: `last round ~${Math.round(newest / 30)} months ago` }); }
    else factors.push({ label: 'Funding recency', points: 0, note: 'last round over 3 years ago' });
  } else if (i.stage === 'bootstrapped') { score -= 3; factors.push({ label: 'Bootstrapped', points: -3, note: 'no external runway visible; depends on revenue' }); }

  const pos = i.signals.filter((s) => s.polarity === 'positive' && ageDays(s.occurredAt, now) < 365);
  if (pos.length) {
    evidence++;
    const pts = Math.min(14, pos.length * 3);
    score += pts; factors.push({ label: 'Growth signals', points: pts, note: `${pos.length} positive signal(s) in 12 months` });
  }
  if (i.openRoleCount > 0) { evidence++; const pts = Math.min(8, 3 + i.openRoleCount); score += pts; factors.push({ label: 'Active hiring', points: pts, note: `${i.openRoleCount} open role(s)` }); }

  for (const s of i.signals.filter((x) => x.polarity === 'negative')) {
    const def = SIGNAL_BY_TYPE[s.type]; if (!def) continue;
    const decay = Math.pow(0.5, ageDays(s.occurredAt, now) / 120);
    const pts = -Math.round(def.points * s.confidence * (s.strength / 100) * decay * 1.6);
    if (pts) { evidence++; score += pts; factors.push({ label: def.label, points: pts, note: `confidence ${Math.round(s.confidence * 100)}%, ${Math.round(ageDays(s.occurredAt, now))}d ago` }); }
  }
  if (i.signals.some((s) => s.type === 'shutdown' && s.confidence >= 0.6)) score = Math.min(score, 10);
  score = clamp(Math.round(score), 0, 100);
  const confidence = clamp(0.25 + evidence * 0.15, 0.25, 0.85);
  const band = score >= 70 ? 'looks stable' : score >= 45 ? 'neutral / unclear' : 'shows stress';
  const neg = factors.filter((f) => f.points < 0).map((f) => f.label);
  const assessment = `Inferred stability ${score}/100 (${band}), confidence ${Math.round(confidence * 100)}%.${neg.length ? ` Concerns: ${neg.join(', ')}.` : ''}${evidence === 0 ? ' Very little public data — treat as unknown.' : ''}`;
  return { score, confidence, assessment, factors };
}

// ───────────────────────── profile alignment ─────────────────────────

export interface ProfileAlignment { ratio: number; factors: (FactorLine & { ratio: number })[]; matchedSkills: string[]; confidence: number }

export function alignProfile(text: string, profile: Profile, opts: { companyText?: string; founderFacingCue?: number; priorCompanyMatch?: boolean } = {}): ProfileAlignment {
  const t = text.toLowerCase();
  const matchedSkills = profile.skills.filter((s) => t.includes(s.toLowerCase()));
  const ct = `${t} ${(opts.companyText ?? '').toLowerCase()}`;
  const matchedInd = profile.industries.filter((s) => ct.includes(s.toLowerCase()));
  const gtmExp = ['gtm', 'go-to-market', 'commercial', 'revenue', 'pipeline', 'growth', 'sales'].filter((k) => t.includes(k)).length;
  const factors = [
    { label: 'Skills match', ratio: clamp(matchedSkills.length / 6, 0, 1), max: 4, note: matchedSkills.length ? `${matchedSkills.length} of your skills appear (${matchedSkills.slice(0, 4).join(', ')})` : 'No overlap with listed skills' },
    { label: 'Industry experience', ratio: clamp(matchedInd.length / 2, 0, 1), max: 3, note: matchedInd.length ? `Overlaps: ${matchedInd.slice(0, 3).join(', ')}` : 'No overlap with industry experience' },
    { label: 'GTM / commercial experience', ratio: clamp(gtmExp / 3, 0, 1), max: 2, note: `${gtmExp} GTM/commercial cue(s)` },
    { label: 'Founder-facing experience', ratio: profile.founderFacing ? clamp(opts.founderFacingCue ?? 0, 0, 1) : 0, max: 1, note: (opts.founderFacingCue ?? 0) > 0 ? 'Works with founders' : 'No founder-facing cue' },
  ].map((f) => ({ ...f, points: f.ratio * f.max }));
  const ratio = factors.reduce((a, f) => a + f.points, 0) / 10;
  return { ratio: clamp(ratio, 0, 1), factors, matchedSkills, confidence: t.length > 200 ? 0.8 : 0.5 };
}
