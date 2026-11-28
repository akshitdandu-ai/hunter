import type { Profile, Targeting } from '../settings-schema';
import type { Seniority } from '../domain';
import type { RoleAssessment } from './types';
import { clamp, normalizeTitle } from '../lib/text';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function phraseRegex(phrase: string): RegExp {
  const p = normalizeTitle(phrase).replace(/'/g, '');
  return new RegExp(`(^|\\s)${esc(p).replace(/\s+/g, '\\s+')}(?=\\s|$)`, 'i');
}
const norm = (t: string) => normalizeTitle(t.replace(/['’]/g, ''));

const SENIOR_MARKER = /\b(head|director|vp|vice president|svp|avp|chief|general manager|country manager|principal|lead|founding|manager)\b/;
const HARD_EXCLUDE = /\b(intern|internship|trainee|sdr|bdr|telecall\w*|tele ?sales|sales development representative|business development representative|customer support|customer service|executive assistant|data entry)\b/;

const KEYWORDS = {
  ownership: ['own ', 'owning', 'ownership', 'end-to-end', 'end to end', 'p&l', 'build from scratch', 'zero to one', '0 to 1', '0-1', 'strategy', 'strategic', 'roadmap', 'define the', 'set up', 'establish', 'first hire', 'founding', 'decision', 'build the', 'building the', 'lead the', 'accountable', 'drive the'],
  gtm: ['gtm', 'go-to-market', 'go to market', 'revenue', 'pipeline', 'growth', 'commercial', 'partnership', 'pricing', 'market entry', 'demand generation', 'positioning', 'enterprise sales', 'customer acquisition', 'sales strategy'],
  building: ['new market', 'market expansion', 'expand into', 'launch', 'from scratch', 'new vertical', 'zero to one', '0 to 1', 'build a team', 'build and lead', 'set up the', 'greenfield', 'new geography', 'new business'],
  founderFacing: ['founder', 'co-founder', 'cofounder', 'ceo', 'report to', 'reports to', 'reporting to', 'leadership team', 'directly with', "founder's office", 'founders office'],
  junior: ['cold call', 'cold calling', 'telecall', 'fresher', 'freshers', 'entry level', 'entry-level', 'daily calls', 'call targets', 'data entry', 'assist the', 'support the team', 'training will be provided', 'no experience', '0-1 year', '0-2 years', '0 to 2 years', '1-2 years', 'walk-in'],
};

function countHits(text: string, kws: string[]): number {
  let n = 0;
  for (const k of kws) if (text.includes(k)) n++;
  return n;
}

// Function of the role, judged from the TITLE first. A senior title in the wrong function (Legal Manager, Security Engineer…) is not a target.
const GTM_TITLE = /\b(gtm|go[- ]to[- ]market|growth|commercial|revenue|sales|business (development|lead|head|unit|strategy|partner\w*|category)|partnerships?|alliances?|strateg(y|ic)|marketing|markets?|expansion|category|vertical|chief of staff|founder'?s? office|general manager|country (manager|head)|regional (manager|head)|enterprise|channel|demand generation|account (management|director)|monetization|pricing)\b/i;
const NON_GTM_TITLE = /\b(legal|counsel|compliance|risk|audit|security|infosec|engineer(ing)?|developer|architect|devops|sre|qa|sdet|data (scientist|engineer|analyst)|machine learning|designer|design|ux|ui|product (manager|owner|lead)|program manager|people|hr|human resources|talent|recruit\w*|payroll|finance|financial|fp&a|accountant|accounts?|tax|treasury|procurement|admin\w*|facilit\w+|office manager|support|helpdesk|network|infra\w*|database|researcher|scientist|clinical|copywriter|copy|video|editor|builder)\b/i;

export function titleDomain(title: string, tier: 1 | 2 | 3 | null): { domain: 'gtm' | 'adjacent' | 'other'; word: string | null } {
  const t = norm(title);
  const non = NON_GTM_TITLE.exec(t);
  if (tier) return { domain: 'gtm', word: null };
  const gtm = GTM_TITLE.test(t);
  if (gtm && !non) return { domain: 'gtm', word: null };
  if (non && !gtm) return { domain: 'other', word: non[1] };
  return { domain: 'adjacent', word: non?.[1] ?? null };
}

export function extractMinYears(text: string): number | null {
  const m = [...text.toLowerCase().matchAll(/(\d{1,2})\s*(?:\+|\s*(?:-|–|to)\s*\d{1,2})?\s*(?:years|yrs|year)\b/g)];
  if (!m.length) return null;
  // The first "N years of experience"-looking figure is the requirement; later ones are often company age.
  const ctx = [...text.toLowerCase().matchAll(/(\d{1,2})\s*(?:\+|\s*(?:-|–|to)\s*\d{1,2})?\s*(?:years|yrs|year)\s*(?:of\s*)?(?:relevant\s*|work\s*|professional\s*)?(?:experience|exp)/g)];
  const pick = (ctx[0] ?? m[0]);
  return Number(pick[1]);
}

export function titleSeniority(title: string): Seniority {
  const t = norm(title);
  if (/\b(intern|internship|trainee)\b/.test(t)) return 'intern';
  if (/\b(chief|ceo|coo|cmo|cro|cgo|president)\b/.test(t) && !/chief of staff/.test(t)) return 'executive';
  if (/\b(head of|head|vp|vice president|svp|avp|director|country head|country manager)\b/.test(t)) return 'head';
  if (/\b(chief of staff|lead|principal|founding|general manager)\b/.test(t)) return 'lead';
  if (/\bmanager\b/.test(t)) return /\b(senior|sr)\b/.test(t) ? 'manager' : 'manager';
  if (/\b(junior|jr|associate|executive|assistant|entry|fresher|representative|coordinator|analyst)\b/.test(t)) return 'junior';
  if (/\b(senior|sr)\b/.test(t)) return 'senior_ic';
  return 'unknown';
}

const RANK: Record<Seniority, number> = { intern: 0, junior: 1, ic: 2, senior_ic: 3, unknown: 3, manager: 4, lead: 5, head: 6, executive: 7 };
const FROM_RANK: Seniority[] = ['intern', 'junior', 'ic', 'senior_ic', 'manager', 'lead', 'head', 'executive'];
const rankToSeniority = (r: number): Seniority => FROM_RANK[clamp(r, 0, 7)] === 'senior_ic' && r === 3 ? 'senior_ic' : FROM_RANK[clamp(r, 0, 7)];

export interface RoleInput { title: string; description?: string | null; department?: string | null }

/**
 * Heuristic role classifier. Title gives a prior (tier + seniority); the description can raise or lower it:
 * "titles alone must not determine seniority". Returns a full RoleAssessment so the AI classifier can be a drop-in.
 */
export function assessRoleHeuristic(input: RoleInput, targeting: Targeting, _profile?: Profile): RoleAssessment {
  const title = norm(input.title);
  const desc = (input.description ?? '').toLowerCase();
  const hasDescription = desc.trim().length >= 120;
  const tiers = targeting.roleTiers;
  const reasons: string[] = [];
  const concerns: string[] = [];

  let tier: 1 | 2 | 3 | null = null;
  let matched: string | null = null;
  for (const [t, list] of [[1, tiers.tier1], [2, tiers.tier2], [3, tiers.tier3]] as const) {
    // longest phrase wins within a tier; lowest tier number wins overall
    const hits = list.filter((p) => phraseRegex(p).test(title)).sort((a, b) => b.length - a.length);
    if (hits.length) { tier = t; matched = hits[0]; break; }
  }

  const cues = {
    ownership: clamp(countHits(desc, KEYWORDS.ownership) / 4, 0, 1),
    gtm: clamp((countHits(desc, KEYWORDS.gtm) + (/\b(gtm|growth|commercial|revenue|business|partnership|sales|market)\b/.test(title) ? 2 : 0)) / 5, 0, 1),
    building: clamp(countHits(desc, KEYWORDS.building) / 3, 0, 1),
    founderFacing: clamp(countHits(desc, KEYWORDS.founderFacing) / 2, 0, 1),
    junior: clamp(countHits(desc, KEYWORDS.junior) / 2, 0, 1),
  };
  const minYears = extractMinYears(desc);

  // ── seniority: title prior, then description evidence ──
  let rank = RANK[titleSeniority(input.title)];
  const titleLevel = titleSeniority(input.title);
  if (hasDescription) {
    if (minYears !== null) {
      if (minYears <= 2 && rank >= RANK.manager) { rank = RANK.junior; concerns.push(`Titled "${input.title}" but asks for only ${minYears} years' experience — likely an execution role.`); }
      else if (minYears >= 8 && rank < RANK.lead) { rank = RANK.lead; reasons.push(`Asks for ${minYears}+ years, which signals real seniority despite the title.`); }
      else if (minYears >= 5 && rank <= RANK.senior_ic && rank >= RANK.junior) { rank = Math.max(rank, RANK.manager); }
    }
    if (cues.junior >= 1 && rank >= RANK.manager && cues.ownership < 0.5) { rank = RANK.junior; concerns.push('Description reads like call/target-driven execution rather than ownership.'); }
    if (rank <= RANK.senior_ic && rank >= RANK.junior && cues.ownership >= 0.75 && cues.founderFacing >= 0.5 && (cues.building >= 0.33 || cues.gtm >= 0.6)) {
      rank = RANK.lead; reasons.push('Founder-facing role with building/ownership scope — treated as lead-level despite an unusual title.');
    }
  }
  const seniority = rankToSeniority(rank);

  // ── exclusion ──
  let excluded = false; let exclusionReason: string | null = null;
  const hard = HARD_EXCLUDE.test(title);
  const excludeHit = tiers.exclude.find((p) => phraseRegex(p).test(title));
  if (hard) { excluded = true; exclusionReason = `Junior / execution title (${excludeHit ?? 'excluded role'}).`; }
  else if (excludeHit && !SENIOR_MARKER.test(title) && tier === null) { excluded = true; exclusionReason = `Junior / execution title ("${excludeHit}").`; }
  else if (excludeHit && tier === null && !(rank >= RANK.lead)) { excluded = true; exclusionReason = `Matches excluded title pattern "${excludeHit}" without senior scope.`; }
  if (!excluded && (seniority === 'junior' || seniority === 'intern')) {
    excluded = true; exclusionReason = seniority === 'intern' ? 'Internship.' : 'Below the minimum GTM-Manager level.';
  }
  if (!excluded && /founder'?s? office|chief of staff/.test(title) && hasDescription) {
    const admin = countHits(desc, ['calendar', 'schedule meetings', 'travel arrangements', 'administrative', 'coordination only', 'executive assistant', 'inbox']);
    if (admin >= 2 && cues.ownership < 0.5) { excluded = true; exclusionReason = "Founder's Office role that reads as administrative/coordination."; }
  }

  // ── function gate: a clearly non-commercial function is out of scope however senior it is ──
  const dom = titleDomain(input.title, tier);
  let domain = dom.domain;
  if (!excluded && domain === 'other') { excluded = true; exclusionReason = `Outside GTM / commercial / growth scope (a ${dom.word} role).`; }
  else if (!excluded && domain === 'adjacent' && hasDescription && cues.gtm < 0.3) { domain = 'other'; excluded = true; exclusionReason = 'Outside GTM scope — the description shows little commercial, growth or market responsibility.'; }

  if (tier) reasons.push(`Title matches a Tier ${tier} target ("${matched}").`);
  else if (!excluded) reasons.push('Title is not on the target list; judged on description and seniority.');
  if (cues.ownership >= 0.5) reasons.push('Description shows strategic ownership / decision rights.');
  if (cues.building >= 0.34) reasons.push('Involves building or expanding a market, vertical or function.');
  if (cues.founderFacing >= 0.5) reasons.push('Works directly with founders / leadership.');
  if (!hasDescription) concerns.push('No usable job description — assessed from title only.');
  if (seniority === 'senior_ic' || seniority === 'ic') concerns.push('Individual-contributor scope; below the target manager/lead level.');
  if (titleLevel !== seniority && !excluded) reasons.push(`Seniority assessed as "${seniority}" from the description (title implied "${titleLevel}").`);

  const skills = Object.entries({ gtm: 'GTM', 'go-to-market': 'GTM', outbound: 'Outbound', pipeline: 'Pipeline building', partnership: 'Partnerships', pricing: 'Pricing', analytics: 'Analytics', 'market research': 'Market research', negotiation: 'Negotiation', saas: 'B2B SaaS', crm: 'CRM', 'demand generation': 'Demand generation' })
    .filter(([k]) => desc.includes(k)).map(([, v]) => v);

  const confidence = clamp((hasDescription ? 0.75 : 0.45) + (tier ? 0.1 : 0) + (minYears !== null ? 0.05 : 0), 0.2, 0.9);

  return {
    source: 'heuristic', tier, domain, matchedTitle: matched, seniority, excluded, exclusionReason, cues, minYears, hasDescription,
    confidence, reasons, concerns, skills: [...new Set(skills)],
  };
}

/** Component points (max 30 at default weights) as a 0..1 ratio per factor. */
export function roleFactorRatios(a: RoleAssessment): { key: string; label: string; ratio: number; max: number; note: string }[] {
  const neutral = (v: number) => (a.hasDescription ? v : 0.5);
  const tierRatio = a.tier === 1 ? 1 : a.tier === 2 ? 0.75 : a.tier === 3 ? 0.5 : 0.25;
  const senRatio: Record<Seniority, number> = { executive: 1, head: 1, lead: 0.85, manager: 0.7, senior_ic: 0.4, unknown: 0.5, ic: 0.25, junior: 0.08, intern: 0 };
  return a.excluded
    ? [
      { key: 'title', label: 'Title alignment', ratio: 0, max: 6, note: a.exclusionReason ?? 'Excluded title' },
      { key: 'seniority', label: 'Seniority', ratio: senRatio[a.seniority], max: 6, note: `Assessed as ${a.seniority}` },
      { key: 'ownership', label: 'Strategic ownership', ratio: 0, max: 6, note: 'Excluded role' },
      { key: 'gtm', label: 'GTM / commercial / growth scope', ratio: 0, max: 6, note: 'Excluded role' },
      { key: 'building', label: 'Market / business building', ratio: 0, max: 3, note: 'Excluded role' },
      { key: 'founder', label: 'Founder-facing', ratio: 0, max: 3, note: 'Excluded role' },
    ]
    : [
      { key: 'title', label: 'Title alignment', ratio: tierRatio, max: 6, note: a.tier ? `Tier ${a.tier}: ${a.matchedTitle}` : 'Not a listed target title' },
      { key: 'seniority', label: 'Seniority', ratio: senRatio[a.seniority], max: 6, note: `Assessed as ${a.seniority}` },
      { key: 'ownership', label: 'Strategic ownership', ratio: neutral(a.cues.ownership), max: 6, note: a.hasDescription ? `${Math.round(a.cues.ownership * 100)}% of ownership cues` : 'No description — neutral' },
      { key: 'gtm', label: 'GTM / commercial / growth scope', ratio: neutral(a.cues.gtm), max: 6, note: a.hasDescription ? `${Math.round(a.cues.gtm * 100)}% of GTM cues` : 'No description — neutral' },
      { key: 'building', label: 'Market / business building', ratio: neutral(a.cues.building), max: 3, note: a.hasDescription ? `${Math.round(a.cues.building * 100)}% of building cues` : 'No description — neutral' },
      { key: 'founder', label: 'Founder-facing', ratio: neutral(a.cues.founderFacing), max: 3, note: a.hasDescription ? `${Math.round(a.cues.founderFacing * 100)}% of founder-facing cues` : 'No description — neutral' },
    ];
}
