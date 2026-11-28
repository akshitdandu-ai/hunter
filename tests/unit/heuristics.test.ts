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
