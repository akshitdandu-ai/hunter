import type { ActivityAnalysis, CompanyClassification } from './schemas';
import type { ActivityCategory } from '../domain';
import { cleanTitle, truncate } from '../lib/text';

// Deterministic analysers. They are the offline fallback for every AI task and also the grounding baseline:
// they only ever report what is literally present in the text.

type Sig = ActivityAnalysis['signals'][number];

const lower = (s: string) => s.toLowerCase();

/** Extracts the sentence containing the match as a short verbatim quote. */
function quoteAround(text: string, idx: number, len: number): string {
  const start = Math.max(text.lastIndexOf('.', idx - 1) + 1, text.lastIndexOf('\n', idx - 1) + 1, idx - 140, 0);
  const endDot = text.indexOf('.', idx + len);
  const end = Math.min(endDot === -1 ? text.length : endDot + 1, idx + len + 160, text.length);
  return text.slice(start, end).trim();
}

interface Rule { type: string; re: RegExp; strength: number; confidence: number; category: ActivityCategory; label: string }

const COMMERCIAL_ROLE = '(?:gtm|go[- ]to[- ]market|growth|commercial|sales|revenue|business development|marketing|partnerships?|chief of staff|founder.?s office|business head|category|market(?:ing)? lead)';

const RULES: Rule[] = [
  { type: 'hiring_commercial_leadership', re: new RegExp(`\\b(?:hiring|looking for|searching for|seeking|recruiting|on the hunt for|open(?:ing)? (?:a )?role for|join us as)\\b[^.\\n]{0,60}\\b(?:head of ${COMMERCIAL_ROLE}|vp(?: of)? ${COMMERCIAL_ROLE}|${COMMERCIAL_ROLE} (?:head|lead|leader|manager)|cro|cmo|chief (?:revenue|growth|marketing|commercial) officer|general manager|country manager)`, 'i'), strength: 85, confidence: 0.75, category: 'hiring', label: 'Hiring commercial/growth leadership' },
  { type: 'hiring_chief_of_staff', re: /\b(?:hiring|looking for|seeking|recruiting)\b[^.\n]{0,40}\b(?:chief of staff|founder.?s office|strategic initiatives)/i, strength: 75, confidence: 0.75, category: 'hiring', label: "Hiring Chief of Staff / Founder's Office" },
  { type: 'building_sales_team', re: /\b(?:building|scaling|expanding|growing|setting up|hiring for)\b[^.\n]{0,30}\b(?:our|the|a)?\s*(?:sales|gtm|go[- ]to[- ]market|commercial|revenue) team/i, strength: 75, confidence: 0.7, category: 'hiring', label: 'Building a sales/GTM team' },
  { type: 'building_marketing_team', re: /\b(?:building|scaling|expanding|growing|setting up|hiring for)\b[^.\n]{0,30}\b(?:our|the|a)?\s*marketing team/i, strength: 60, confidence: 0.65, category: 'hiring', label: 'Building a marketing team' },
  { type: 'multiple_commercial_roles', re: new RegExp(`\\b(?:multiple|several|\\d+|a few|new)\\s+(?:open\\s+)?(?:roles|positions|openings)\\b[^.\\n]{0,60}\\b${COMMERCIAL_ROLE}`, 'i'), strength: 70, confidence: 0.6, category: 'hiring', label: 'Multiple commercial roles' },
  { type: 'hiring_new_market', re: /\b(?:hiring|recruiting|building a team)\b[^.\n]{0,60}\b(?:for|to launch|to expand into|in)\b[^.\n]{0,30}\b(?:new market|new geography|middle east|uae|southeast asia|us market|new vertical)/i, strength: 70, confidence: 0.6, category: 'hiring', label: 'Hiring for a new market' },
  { type: 'founder_hiring_intent', re: /\b(?:we(?:'| a)?re hiring|we are hiring|i(?:'| a)?m hiring|i am hiring|is hiring|are hiring|hiring for|come build with us|join our team|dm me if you|we(?:'| a)?re looking for|we are looking for|looking to hire)\b/i, strength: 70, confidence: 0.55, category: 'hiring', label: 'Hiring intent' },
  { type: 'founder_gtm_challenge', re: /\b(?:struggl\w+ with|hardest part|biggest challenge|figuring out)\b[^.\n]{0,50}\b(?:gtm|go[- ]to[- ]market|sales|distribution|pricing|customer acquisition|growth)/i, strength: 55, confidence: 0.5, category: 'other', label: 'Founder discusses a GTM challenge' },
  { type: 'founder_expansion_intent', re: /\b(?:plan(?:ning|s)? to|will be|about to|set to|aim(?:ing)? to|looking to)\b[^.\n]{0,25}\b(?:expand|enter|launch in|go international|scale (?:to|into))/i, strength: 60, confidence: 0.5, category: 'expansion', label: 'Expansion intent' },
  { type: 'layoffs', re: /\b(?:lays? off|laid off|layoffs?|job cuts?|retrench\w*|downsiz\w+|let go of \d+|cuts? (?:its )?(?:workforce|staff|headcount))/i, strength: 85, confidence: 0.85, category: 'layoff', label: 'Layoffs' },
  { type: 'shutdown', re: /\b(?:shuts? down|shutting down|shut down|winds? up|winding up|ceas(?:es|ing) operations|closes? (?:its )?doors|goes? bust|declares? insolvency)\b/i, strength: 95, confidence: 0.8, category: 'layoff', label: 'Shutdown' },
  { type: 'hiring_freeze', re: /\bhiring freeze|freez(?:es|ing) hiring|pauses? hiring\b/i, strength: 80, confidence: 0.8, category: 'other', label: 'Hiring freeze' },
  { type: 'financial_difficulty', re: /\b(?:cash crunch|runway (?:ends|running out|shrinks)|delays? salar(?:y|ies)|salary delays?|unable to pay|defaults? on|insolven\w+|struggl\w+ to raise|burn rate concerns?)\b/i, strength: 80, confidence: 0.7, category: 'other', label: 'Financial difficulty' },
  { type: 'restructuring', re: /\b(?:restructur\w+|reorgani[sz]\w+|pivots? away|strategic review)\b/i, strength: 55, confidence: 0.6, category: 'other', label: 'Restructuring' },
  { type: 'leadership_departure', re: /\b(?:ceo|cto|coo|cmo|cro|co-?founder|head of [a-z ]{3,25}|vp [a-z ]{3,20})\b[^.\n]{0,40}\b(?:steps? down|resigns?|quits?|exits?|leaves|has left|departs?)\b|\b(?:steps? down|resigns?|quits?|exits?|departs?)\b[^.\n]{0,30}\b(?:as|from)\b[^.\n]{0,20}\b(?:ceo|cto|coo|cmo|cro|co-?founder|head of)/i, strength: 60, confidence: 0.65, category: 'leadership_change', label: 'Major leadership departure' },
  { type: 'product_discontinued', re: /\b(?:discontinu\w+|sunsets?|sunsetting|shuts? down (?:its|the) (?:app|product|platform))\b/i, strength: 60, confidence: 0.6, category: 'other', label: 'Product discontinued' },
  { type: 'new_gtm_leader', re: new RegExp(`\\b(?:appoints?|appointed|names?|hires?|hired|welcomes?|onboards?|ropes in|taps|elevates?|promotes?|joins?(?: [A-Z][\\w.]+){0,3} as)\\b[^.\\n]{0,70}\\b(?:head of ${COMMERCIAL_ROLE}|vp(?: of)? ${COMMERCIAL_ROLE}|chief (?:revenue|growth|marketing|commercial|business) officer|cro|cmo|cbo|cgo|${COMMERCIAL_ROLE} (?:head|lead|director))`, 'i'), strength: 80, confidence: 0.75, category: 'leadership_change', label: 'New GTM/commercial leader' },
  { type: 'new_ceo', re: /\b(?:appoints?|appointed|names?|new|elevates?|promotes?|ropes in)\b[^.\n]{0,40}\b(?:ceo|chief executive)/i, strength: 60, confidence: 0.65, category: 'leadership_change', label: 'New CEO' },
  { type: 'acquisition', re: /\b(?:acquires?|acquired by|acquisition of|acqui-?hires?|merges? with|to buy)\b/i, strength: 55, confidence: 0.6, category: 'acquisition', label: 'Acquisition' },
  { type: 'market_expansion', re: /\b(?:expands?|expanding|expansion|enters?|entering|forays? into|launch(?:es|ed)? (?:operations )?in|opens? (?:a )?(?:new )?(?:office|hub|centre|center)|goes? global|international expansion|new markets?)\b/i, strength: 65, confidence: 0.6, category: 'expansion', label: 'Market expansion' },
  { type: 'product_launch', re: /\b(?:launch(?:es|ed|ing)?|unveils?|introduces?|rolls? out|debuts?|releases?|announces? (?:the )?(?:launch|release))\b[^.\n]{0,60}\b(?:product|platform|app|suite|feature|tool|solution|agent|copilot|api|version|offering|vertical)/i, strength: 60, confidence: 0.55, category: 'product_launch', label: 'Product launch' },
  { type: 'new_vertical', re: /\b(?:new vertical|new business (?:line|unit|vertical)|ventures? into|diversif\w+ into|enters? the [a-z ]{3,25} (?:space|segment|category))\b/i, strength: 65, confidence: 0.55, category: 'expansion', label: 'New vertical' },
  { type: 'customer_win', re: /\b(?:onboards?|signs?|wins?|bags?|lands?|adds?|crosses?|serves?|powers?)\b[^.\n]{0,40}\b(?:customers?|clients?|brands?|enterprise deal|contract|retailers|merchants|sellers)\b/i, strength: 55, confidence: 0.5, category: 'customer_win', label: 'Customer win' },
  { type: 'partnership', re: /\b(?:partners? with|partnership with|teams? up with|ties? up with|collaborat\w+ with|strategic alliance|integrat\w+ with)\b/i, strength: 50, confidence: 0.55, category: 'partnership', label: 'Partnership' },
  { type: 'growth_milestone', re: /\b(?:crosses?|surpass\w*|hits?|reaches?|achiev\w+|touch\w+)\b[^.\n]{0,40}\b(?:arr|mrr|revenue|\d+\s?(?:k|m|million|lakh|crore)\+?\s*(?:users|customers|merchants|brands|orders)|profitab\w+|[0-9]+x growth)/i, strength: 60, confidence: 0.55, category: 'news', label: 'Growth milestone' },
  { type: 'accelerator', re: /\b(?:joins?|selected (?:for|by|into)|admitted (?:to|into)|part of|cohort of|batch of)\b[^.\n]{0,30}\b(?:y combinator|yc|techstars|antler|surge|axilor|500 global|accelerator|incubator|google for startups|nasscom)/i, strength: 55, confidence: 0.65, category: 'funding', label: 'Accelerator' },
];

const FUNDING_VERB = /\b(?:raises?|raised|secures?|secured|bags?|bagged|lands?|landed|closes?|closed|garners?|gets?|picks? up|mops? up|receives?|attracts?|funding|funded|invests? in|investment in|backs?|backed)\b/i;

export type Round = NonNullable<ActivityAnalysis['funding']>['round'];

export function detectRound(text: string): Round | null {
  const t = lower(text);
  const pats: [RegExp, Round][] = [
    [/pre[- ]?series[- ]?a\b/, 'seed'], [/pre[- ]?seed/, 'pre_seed'], [/\bseed\b/, 'seed'], [/series[- ]?a\b/, 'series_a'], [/series[- ]?b\b/, 'series_b'],
    [/series[- ]?c\b/, 'series_c'], [/series[- ]?[d-h]\b/, 'series_d_plus'], [/\bbridge\b/, 'bridge'], [/\bdebt\b|venture debt/, 'debt'], [/\bgrant\b/, 'grant'], [/\bstrategic\b/, 'strategic'],
  ];
  // The round named FIRST is the one being announced ("raises $14M in Series A … after its seed round").
  let best: { idx: number; r: Round } | null = null;
  for (const [re, r] of pats) { const m = re.exec(t); if (m && (!best || m.index < best.idx)) best = { idx: m.index, r }; }
  return best?.r ?? null;
}

const INR_PER_USD = 83;
export function parseAmount(text: string): { text: string; usd: number | null } | null {
  const usd = /(?:\$|usd\s?|us\$)\s?(\d+(?:\.\d+)?)\s?(k|thousand|m|mn|million|b|bn|billion)\b(?!\s*(?:valuation|revenue|arr|market|worth|users|customers))/i.exec(text);
  const inr = /(?:₹|rs\.?|inr)\s?(\d+(?:[.,]\d+)?)\s?(crore|cr|lakh|lakhs|mn|million|bn|billion)\b(?!\s*(?:valuation|revenue|arr|market|worth|fund\b))/i.exec(text);
  // The first amount in the text is the headline figure (a USD figure often appears later as a conversion or a valuation).
  if (usd && (!inr || usd.index <= inr.index)) {
    const n = Number(usd[1]); const u = usd[2].toLowerCase();
    const mult = u.startsWith('k') || u.startsWith('thousand') ? 1e3 : u.startsWith('b') ? 1e9 : 1e6;
    return { text: usd[0].trim(), usd: Math.round(n * mult) };
  }
  if (inr) {
    const n = Number(inr[1].replace(/,/g, '')); const u = inr[2].toLowerCase();
    const rupees = u.startsWith('cr') ? n * 1e7 : u.startsWith('lakh') ? n * 1e5 : u.startsWith('b') ? n * 1e9 : n * 1e6;
    return { text: inr[0].trim(), usd: Math.round(rupees / INR_PER_USD) }; // approximate conversion; amount_text keeps the original
  }
  return null;
}

const WORD = String.raw`[A-Z][A-Za-z0-9&\-']*(?:\.[A-Za-z0-9]+)*`;
const NAME = String.raw`${WORD}(?:[ \t]+(?:${WORD}|of)){0,3}`;

export function detectInvestors(text: string): { investors: string[]; lead: string | null } {
  const investors = new Set<string>();
  let lead: string | null = null;
  const clean = (s: string) => s.replace(/\s+(?:and|with|along|participation|to|for|as|at|in|which|that|its|the)\s*$/i, '').trim();
  const split = (s: string) => s.split(/,|\band\b|&/).map((x) => clean(x)).filter((x) => x && /^[A-Z]/.test(x) && x.length < 40);
  const ledBy = text.match(new RegExp(String.raw`\b(?:led|co-led|spearheaded)\s+by\s+(${NAME}(?:\s*(?:,|and|&)\s*${NAME})*)`));
  if (ledBy) { const names = split(ledBy[1]); lead = names[0] ?? null; names.forEach((n) => investors.add(n)); }
  const part = text.match(new RegExp(String.raw`\b(?:participation from|with participation of|backed by|investors? (?:including|include)|from existing investors?|along with|existing investors?)\s+(${NAME}(?:\s*(?:,|and|&)\s*${NAME}){0,5})`));
  if (part) split(part[1]).forEach((n) => investors.add(n));
  return { investors: [...investors].slice(0, 8), lead };
}

const SUBJECT_VERBS = 'raises|raised|secures|secured|bags|bagged|lands|landed|closes|closed|garners|gets|picks up|mops up|receives|attracts|launches|launched|unveils|introduces|appoints|names|hires|expands|enters|acquires|partners|announces|onboards|signs|crosses|wins|rolls out|lays off|shuts down|opens|ropes in|taps|joins|turns|doubles|triples|plans|files|set to|aims|looks|eyes|is hiring|hiring|goes|forays|debuts|releases|completes|backed|backs|invests';

const DESCRIPTOR = /\b(startup|start-up|brand|provider|platform|company|firm|unicorn|maker|player|marketplace|studio|app|major|giant)\b/gi;
const NOT_A_COMPANY = /\b(exec|executive|founder|co-?founder|ceo|cto|coo|minister|govt|government|ex-[a-z]+|investors?|vcs?|ecosystem|report|study|survey)\b/i;
export const looksLikeInvestor = (name: string) => /(ventures?|capital|partners|fund|funds|investors|angels?|holdings|equity|vc)$/i.test(name.trim());

function cleanName(raw: string): string | null {
  let name = raw.trim().replace(/[:,;]+$/, '');
  name = name.replace(/^(?:india|indian|bengaluru|bangalore|delhi|mumbai|gurugram|gurgaon|pune|hyderabad|chennai)[\u2019']s\s+/i, '');       // "India's Humyn Labs"
  name = name.replace(/^[A-Za-z]+-(?:owned|backed|led|funded)\s+/i, '');                                                              // "Marico-owned Cosmix"
  // "Bengaluru cybersecurity startup Matters.AI" / "Jewellery brand Zavya" → the proper name follows the last descriptor noun
  let last = -1; let len = 0;
  for (const m of name.matchAll(DESCRIPTOR)) { last = m.index!; len = m[0].length; }
  if (last >= 0) name = name.slice(last + len).trim();
  name = name.replace(/^(?:the|d2c|saas|fintech|edtech|healthtech|ai|b2b|[a-z]+-based)\s+/i, '').trim();
  if (!name || !/^[A-Z0-9]/.test(name) || name.length < 2) return null;
  const words = name.split(/\s+/);
  if (words.length > 4) return null;
  if (NOT_A_COMPANY.test(name)) return null;
  if (/[\u2019']s?\s+\S/.test(name)) return null; // "Kabeer Biswas’ M": a person's possessive, not a company name
  if (/^(?:india|indian|how|why|what|this|these|here|top|new|a|an|startup|startups|investors?|vc|vcs|govt|government|rbi|sebi|google|amazon|apple|microsoft|meta|openai)$/i.test(name)) return null;
  if (words.some((w) => /^(?:and|or|but|for|with|as|in|on|of|to)$/i.test(w)) && words.length > 2) return null;
  return name;
}

/**
 * "Acme raises $5M in Series A" → "Acme";  "Prosus set to invest in Vegapay" → "Vegapay" (the investee is the subject).
 * Conservative: returns null unless it looks like a proper company name (not a descriptor, person title or investor story).
 */
export function extractSubjectCompany(title: string): string | null {
  const t = cleanTitle(title).replace(/^\s*(?:exclusive|funding alert|funding|breaking|watch|just in|update|report|analysis|startup news)\s*[:|\-–—]\s*/i, '').replace(/[“”"]/g, '').trim();
  const t0 = t.replace(/^(?:india|indian|bengaluru|bangalore|delhi|mumbai|gurugram|gurgaon|pune|hyderabad|chennai)[\u2019']s\s+/i, '');
  const inv = t0.match(/^.{2,60}?\s+(?:set to invest in|to invest in|invests? in|backs|bets on|leads? [^.]{0,40}?round in)\s+([A-Z][\w.&'’-]*(?:\s+[A-Z][\w.&'’-]*){0,3})/);
  if (inv) return cleanName(inv[1]);
  const m = t0.match(new RegExp(String.raw`^(.{2,70}?)(?:'s\s+[a-z].*)?\s+(?:${SUBJECT_VERBS})\b`, 'i'));
  return m ? cleanName(m[1]) : null;
}

export function detectLocation(text: string): string | null {
  const m = text.match(/\b(bengaluru|bangalore|gurugram|gurgaon|delhi|new delhi|noida|mumbai|pune|hyderabad|chennai|kolkata|ahmedabad|jaipur|kochi|chandigarh|indore)\b/i);
  return m ? m[1].replace(/^./, (c) => c.toUpperCase()) : null;
}

function fundingSignalType(round: Round): string {
  return ({ pre_seed: 'funding_seed', seed: 'funding_seed', series_a: 'funding_series_a', series_b: 'funding_series_b', series_c: 'funding_series_c_plus', series_d_plus: 'funding_series_c_plus', strategic: 'funding_strategic', bridge: 'funding_strategic', debt: 'funding_strategic', grant: 'funding_strategic', accelerator: 'accelerator', unknown: 'funding_seed' } as Record<Round, string>)[round];
}

export interface HeuristicInput { title?: string | null; content?: string | null; sourceType?: string; authorIsLeader?: boolean }

export function analyzeActivityHeuristic(input: HeuristicInput): ActivityAnalysis {
  const title = (input.title ?? '').trim();
  const body = (input.content ?? '').trim();
  const text = `${title}\n${body}`.trim();
  const signals: Sig[] = [];
  const seen = new Set<string>();
  const push = (s: Sig) => { if (!seen.has(s.type)) { seen.add(s.type); signals.push(s); } };

  // Funding: needs a funding verb AND an amount or round — and must not be an ESOP/buy-back/secondary story. "to raise" = planned, not done.
  let funding: ActivityAnalysis['funding'] = null;
  const cleanT = cleanTitle(title);
  const head = `${cleanT}. ${body.slice(0, 600)}`;
  const notFunding = /\b(esop|buy-?back|cash-?out|secondary sale|stake sale|valuation of|revenue|profit|ipo)\b/i.test(cleanT) && !/\braises?\b.*\b(series|seed)\b/i.test(cleanT);
  const planned = /\b(?:to|set to|plans? to|in talks to|looks? to|aims? to|seeks? to|targets?|eyes)\s+(?:raise|raising|invest)\b/i.test(cleanT);
  const investVerb = /\b(?:set to invest in|to invest in|invests? in|backs|bets on)\b/i.test(cleanT);
  const round = detectRound(cleanT) ?? detectRound(body.slice(0, 600));
  const amt = parseAmount(cleanT) ?? parseAmount(body.slice(0, 600));
  const fundingInTitle = !notFunding && (FUNDING_VERB.test(cleanT) || investVerb) && !!(round || amt || investVerb);
  const fundingInBody = !notFunding && FUNDING_VERB.test(head) && !!round && !!amt && !/\bseries [a-h]\b.*\b(last|previous|earlier|in 20\d\d)\b/i.test(body);
  if (fundingInTitle || fundingInBody) {
    const inv = detectInvestors(head);
    funding = { round: round ?? 'unknown', amount_text: amt?.text ?? null, amount_usd: amt?.usd ?? null, investors: inv.investors, lead_investor: inv.lead, planned };
    const idx = lower(text).search(FUNDING_VERB);
    push({
      type: fundingSignalType(funding.round), strength: funding.round === 'series_a' || funding.round === 'series_b' ? (planned ? 60 : 80) : planned ? 50 : 65, confidence: planned ? 0.5 : fundingInTitle ? 0.8 : 0.6,
      evidence_quote: quoteAround(text, Math.max(idx, 0), 6) || title,
      summary: `${planned ? 'Planned / reported (not confirmed) funding' : 'Funding reported'}: ${funding.round.replace(/_/g, ' ')}${funding.amount_text ? ` (${funding.amount_text})` : ''}.`,
    });
  }

  for (const r of RULES) {
    if (seen.has(r.type)) continue;
    // Skip the generic hiring-intent rule if a more specific hiring rule already fired.
    if (r.type === 'founder_hiring_intent' && [...seen].some((t) => t.startsWith('hiring_') || t.startsWith('building_') || t === 'multiple_commercial_roles')) continue;
    // Don't treat "launches"/"expands" inside a layoff or shutdown story as growth.
    if (['market_expansion', 'product_launch', 'customer_win'].includes(r.type) && (seen.has('layoffs') || seen.has('shutdown'))) continue;
    const m = r.re.exec(text);
    if (!m) continue;
    const inTitle = title && r.re.test(title);
    let strength = r.strength; let confidence = r.confidence + (inTitle ? 0.1 : 0);
    // First-person hiring from a leader / founder is a stronger signal than a generic mention.
    if (r.category === 'hiring' || r.type.startsWith('founder_')) {
      const leaderish = input.authorIsLeader || /founder|manual/.test(input.sourceType ?? '');
      if (leaderish) { confidence += 0.1; strength += 10; }
      else if (r.type === 'founder_hiring_intent') { confidence -= 0.1; strength -= 10; }
    }
    push({ type: r.type, strength: Math.min(100, strength), confidence: Math.min(0.95, Math.max(0.2, confidence)), evidence_quote: quoteAround(text, m.index, m[0].length), summary: r.label });
  }

  // Category = strongest signal's category, defaulting to news
  let category: ActivityCategory = 'news';
  if (funding) category = 'funding';
  else {
    const top = [...signals].sort((a, b) => b.strength * b.confidence - a.strength * a.confidence)[0];
    if (top) category = RULES.find((r) => r.type === top.type)?.category ?? 'news';
  }
  if (!signals.length && /\b(?:podcast|interview)\b/i.test(text)) category = 'news';

  const sentence = (body || title).split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
  return {
    category,
    summary: truncate(sentence || title || 'No content', 280),
    subject_company: extractSubjectCompany(title),
    people: [],
    funding,
    location: detectLocation(head),
    signals,
  };
}

/** Drops any signal whose evidence quote is not actually in the source text (anti-hallucination guard). */
export function groundSignals<T extends { evidence_quote: string; confidence: number }>(signals: T[], sourceText: string): T[] {
  const norm = (s: string) => s.toLowerCase().replace(/[\s ]+/g, ' ').replace(/[“”"'’‘]/g, '').trim();
  const hay = norm(sourceText);
  return signals.filter((s) => {
    const q = norm(s.evidence_quote);
    return q.length >= 8 && hay.includes(q);
  });
}

// ───────────────────────── company classification (keyword based) ─────────────────────────

export function classifyCompanyHeuristic(text: string, categories: { name: string; keywords: string[] }[]): CompanyClassification & { matched: { name: string; hits: number }[] } {
  const t = lower(text);
  const matched = categories
    .map((c) => ({ name: c.name, hits: c.keywords.filter((k) => t.includes(lower(k))).length }))
    .filter((c) => c.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  const stage = /\bseries c\b|\bseries d\b/.test(t) ? 'series_c_plus' : /\bseries b\b/.test(t) ? 'series_b' : /\bseries a\b/.test(t) ? 'series_a' : /\bseed\b/.test(t) ? 'seed' : 'unknown';
  const founded = text.match(/\b(?:founded|established|since)\s+(?:in\s+)?(19[89]\d|20[0-2]\d)\b/i);
  return {
    categories: matched.slice(0, 4).map((m) => m.name), matched,
    product_description: null, business_model: null, target_customers: null, positioning: null, gtm_model: null,
    stage_hint: stage, founded_year: founded ? Number(founded[1]) : null, hq_city: detectLocation(text),
    confidence: matched.length ? 0.45 : 0.2,
  };
}
