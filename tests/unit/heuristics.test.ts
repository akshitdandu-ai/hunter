import { describe, expect, it } from 'vitest';
import { analyzeActivityHeuristic as A, detectInvestors, extractSubjectCompany, groundSignals, parseAmount, detectRound } from '@/server/ai/heuristics';

const types = (r: ReturnType<typeof A>) => r.signals.map((s) => s.type);

describe('funding extraction', () => {
  it('parses a Series A headline', () => {
    const r = A({ title: 'Acme Analytics raises $8 million in Series A led by Elevation Capital', content: 'The Bengaluru-based B2B SaaS startup said participation from Accel and Blume Ventures.' });
    expect(r.category).toBe('funding');
    expect(r.funding?.round).toBe('series_a');
    expect(r.funding?.amount_usd).toBe(8_000_000);
    expect(r.funding?.lead_investor).toBe('Elevation Capital');
    expect(r.funding?.investors).toContain('Elevation Capital');
    expect(types(r)).toContain('funding_series_a');
    expect(r.subject_company).toBe('Acme Analytics');
    expect(r.location).toBe('Bengaluru');
  });
  it('handles INR amounts and flags them as converted approximations via amount_text', () => {
    const a = parseAmount('raises Rs 40 crore in seed round');
    expect(a?.text).toMatch(/40 crore/i);
    expect(a?.usd).toBeGreaterThan(4_000_000);
  });
  it('does not invent funding when only a round word appears', () => {
    const r = A({ title: 'How to plan your seed-stage hiring', content: 'An opinion piece about early teams.' });
    expect(r.funding).toBeNull();
  });
  it('round detection', () => {
    expect(detectRound('pre-seed round')).toBe('pre_seed');
    expect(detectRound('Series B funding')).toBe('series_b');
  });
  it('investor parsing', () => {
    const i = detectInvestors('round led by Peak XV Partners with participation from Stellaris Venture Partners and Blume Ventures');
    expect(i.lead).toBe('Peak XV Partners');
    expect(i.investors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('subject company extraction', () => {
  it('extracts conservative names', () => {
    expect(extractSubjectCompany('Dcluttr raises $4M to expand quick commerce analytics')).toBe('Dcluttr');
    expect(extractSubjectCompany('Funding alert: Bengaluru-based Foo Labs secures Rs 20 crore')).toBe('Foo Labs');
    expect(extractSubjectCompany('How startups should hire their first GTM leader')).toBeNull();
    expect(extractSubjectCompany('Top 10 funding rounds this week')).toBeNull();
  });
});

describe('hiring + leadership + growth signals', () => {
  it('detects commercial leadership hiring', () => {
    const r = A({ title: 'Foo is hiring a Head of Growth to build the commercial team', content: '' });
    expect(types(r)).toContain('hiring_commercial_leadership');
  });
  it('treats first-person hiring from a founder as stronger than a generic mention', () => {
    const founder = A({ title: '', content: "We're hiring our first GTM lead in Bangalore. DM me.", sourceType: 'founder_post', authorIsLeader: true });
    const generic = A({ title: '', content: "We're hiring our first GTM lead in Bangalore. DM me.", sourceType: 'news' });
    const f = founder.signals.find((s) => s.type === 'founder_hiring_intent' || s.type.startsWith('hiring'));
    const g = generic.signals.find((s) => s.type === 'founder_hiring_intent' || s.type.startsWith('hiring'));
    expect(f).toBeTruthy(); expect(g).toBeTruthy();
    expect(f!.confidence).toBeGreaterThan(g!.confidence);
  });
  it('detects new GTM leader', () => {
    expect(types(A({ title: 'Foo appoints Priya Rao as Chief Revenue Officer' }))).toContain('new_gtm_leader');
  });
  it('detects expansion and product launch', () => {
    const r = A({ title: 'Foo expands into the Middle East and launches an AI agent platform' });
    expect(types(r)).toEqual(expect.arrayContaining(['market_expansion', 'product_launch']));
  });
  it('detects negative signals and does not count growth inside a layoff story', () => {
    const r = A({ title: 'Foo lays off 20% of staff as it restructures, launches new plan', content: 'The company said it would also expand later.' });
    expect(types(r)).toContain('layoffs');
    expect(types(r)).not.toContain('market_expansion');
    expect(types(r)).not.toContain('product_launch');
    expect(r.category).toBe('layoff');
  });
  it('detects shutdown, hiring freeze and financial difficulty', () => {
    expect(types(A({ title: 'Foo shuts down operations' }))).toContain('shutdown');
    expect(types(A({ title: 'Foo announces a hiring freeze' }))).toContain('hiring_freeze');
    expect(types(A({ title: 'Foo faces cash crunch, delays salaries' }))).toContain('financial_difficulty');
  });
  it('returns no signals for irrelevant content', () => {
    expect(A({ title: 'Ten tips for better meetings', content: 'Keep them short.' }).signals).toEqual([]);
  });
});

describe('grounding guard', () => {
  it('drops signals whose quote is not in the source', () => {
    const src = 'Foo is hiring a Head of Growth to build the commercial team in Mumbai.';
    const kept = groundSignals([
      { evidence_quote: 'hiring a Head of Growth', confidence: 0.8 },
      { evidence_quote: 'raised a Series B from Sequoia', confidence: 0.9 },
      { evidence_quote: 'short', confidence: 0.9 },
    ], src);
    expect(kept).toHaveLength(1);
  });
  it('heuristic signals always pass their own grounding check', () => {
    const text = 'Foo appoints Priya Rao as Chief Revenue Officer. The company is also hiring a Head of Growth.';
    const r = A({ title: '', content: text });
    expect(groundSignals(r.signals, text)).toHaveLength(r.signals.length);
  });
});

// ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Regression tests built from REAL headlines collected from live feeds (Google News RSS, Entrackr, Inc42 …).
// They are quoted verbatim because the synthetic headlines used earlier were too clean to expose these failures.
// ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
import { looksLikeInvestor } from '@/server/ai/heuristics';

describe('real-world headlines (captured from live feeds)', () => {
  const subj = extractSubjectCompany;
  it('extracts the company, not the descriptor or the investor', () => {
    expect(subj('Dialysis care provider VitusCare raises $3 Mn in Series B round')).toBe('VitusCare');
    expect(subj('Jewellery brand Zavya raises Rs 22.6 Cr in pre-Series A round')).toBe('Zavya');
    expect(subj('Orthopaedic healthcare startup OSSO raises Rs 2.5 Cr in extended seed round')).toBe('OSSO');
    expect(subj('Indian EO Startup SatSure Raises $21M, With Sovereign Fund Investment - Via Satellite')).toBe('SatSure');
    expect(subj('Indian space startup SatSure raises ₹60 crore from govt-backed space fund - Business Standard')).toBe('SatSure');
    expect(subj('AI startup Humyn Labs raises $47 million in Series A funding round - Business Standard')).toBe('Humyn Labs');
    expect(subj("India's Humyn Labs Raises $47M in Series A Funding to Expand Physical AI Training - AI Insider")).toBe('Humyn Labs');
    expect(subj('Indian physical AI startup Humyn Labs raises $47m series A - Tech in Asia')).toBe('Humyn Labs');
    expect(subj('Bengaluru cybersecurity startup Matters.AI raises Rs 115 crore as AI agents start moving enterprise data - Indian Startup News')).toBe('Matters.AI');
    expect(subj('Exclusive: Prosus set to invest in Vegapay at $40 Mn valuation')).toBe('Vegapay');
    expect(subj('Exclusive: Namma Yatri raises Rs 27.25 Cr led by Michael & Susan Dell Foundation')).toBe('Namma Yatri');
    expect(subj('Green Aero raises $14 Mn led by Crane Ventures')).toBe('Green Aero');
  });
  it('rejects things that are not companies', () => {
    expect(subj('Dunzo cofounder Kabeer Biswas’ M raises $9 Mn (₹82 Cr) in seed round')).toBeNull();
    expect(subj("Ex-Infosys Exec's Enterprise AI Startup Bags $32 Mn for Agentic Deployment - Analytics India Magazine")).toBeNull();
    expect(subj('Prosus’ India ecosystem crosses 500 Mn users, PayU turns profitable in H1 FY27')).toBeNull();
  });
  it('identifies investor firms so they never enter the startup review queue', () => {
    for (const n of ['Aeravti Ventures', 'CortexSpark Ventures', 'Crane Ventures', 'Tanglin Ventures', 'Elevation Capital', 'Accel Partners']) expect(looksLikeInvestor(n), n).toBe(true);
    for (const n of ['VitusCare', 'Matters.AI', 'Green Aero', 'Humyn Labs']) expect(looksLikeInvestor(n), n).toBe(false);
  });
  it('picks the round named FIRST, treats pre-Series A as seed-stage', () => {
    expect(detectRound('Dialysis care provider VitusCare raises $3 Mn in Series B round after its seed round')).toBe('series_b');
    expect(detectRound('Jewellery brand Zavya raises Rs 22.6 Cr in pre-Series A round')).toBe('seed');
    expect(detectRound('Matters.AI Raises ₹115 Cr in Pre-Series A Round')).toBe('seed');
    expect(detectRound('Orthopaedic startup OSSO raises Rs 2.5 Cr in extended seed round')).toBe('seed');
    expect(detectRound('Humyn Labs raises $47M in Series A, following a seed round last year')).toBe('series_a');
  });
  it('picks the headline amount, converts INR, ignores valuations', () => {
    expect(parseAmount('GIVA raises Rs 90 Cr from BlackSoil; company valued at $100 million')?.text).toMatch(/Rs 90 Cr/i);
    expect(parseAmount('Prosus set to invest in Vegapay at $40 Mn valuation')).toBeNull();
    expect(parseAmount('Matters.AI raises $12m')?.usd).toBe(12_000_000);
    expect(parseAmount('Zavya raises Rs 22.6 Cr')?.usd).toBeGreaterThan(2_500_000);
  });
  it('does not treat an ESOP cash-out as funding, and flags "to raise" as planned', () => {
    expect(A({ title: 'Boba Bhai rolls out Rs 3 Cr ESOP cash-out for early employees', content: 'The brand earlier raised $18 million in Series B.' }).funding).toBeNull();
    const planned = A({ title: 'Exclusive: Matters.AI to raise Rs 110 Cr in pre-Series A led by Tanglin Ventures' });
    expect(planned.funding?.planned).toBe(true);
    expect(planned.signals[0].confidence).toBeLessThanOrEqual(0.5);
    expect(planned.signals[0].summary).toMatch(/not confirmed/);
    expect(A({ title: 'Matters.AI raises $12m in pre-Series A' }).funding?.planned).toBe(false);
  });
  it('an investor investing is funding news about the INVESTEE', () => {
    const r = A({ title: 'Exclusive: Prosus set to invest in Vegapay at $40 Mn valuation' });
    expect(r.subject_company).toBe('Vegapay');
    expect(r.funding).not.toBeNull();
    expect(r.funding?.amount_usd).toBeNull();
  });
  it('a fund launch is not a funding round for a startup', () => {
    const r = A({ title: 'Aeravti Ventures launches Rs 300 Cr Fund II, secures over 50% commitments at first close' });
    expect(r.subject_company && looksLikeInvestor(r.subject_company)).toBe(true);
  });
});
