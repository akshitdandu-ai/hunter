import { describe, expect, it } from 'vitest';
import { assessRoleHeuristic, extractMinYears, titleSeniority } from '@/server/scoring/role';
import { effectiveWeights, scoreOpportunity } from '@/server/scoring/opportunity';
import { assessStability, scoreCompanyFit, alignProfile } from '@/server/scoring/company';
import { classifyProactiveEvidence } from '@/server/scoring/evidence';
import { bandFor } from '@/server/domain';
import { GOOD_DESC, NOW, S, daysAgo, formal, goodCompany, sig } from './helpers';

describe('role assessment', () => {
  const a = (title: string, d = '') => assessRoleHeuristic({ title, description: d }, S.targeting, S.profile);

  it('classifies tier 1/2/3 titles', () => {
    expect(a('Head of Growth').tier).toBe(1);
    expect(a('GTM Manager').tier).toBe(1);
    expect(a("Founder's Office – Strategy").tier).toBe(2);
    expect(a('Chief of Staff').tier).toBe(2);
    expect(a('Senior Business Development Manager').tier).toBe(3);
    expect(a('Country Manager, India').tier).toBe(3);
  });

  it('excludes junior / execution titles', () => {
    for (const t of ['SDR', 'Business Development Executive', 'Sales Executive', 'Inside Sales Associate', 'Marketing Intern', 'Telecaller', 'Customer Support Executive']) {
      expect(a(t).excluded, t).toBe(true);
    }
  });

  it('does not exclude senior titles that merely contain an excluded word', () => {
    expect(a('Head of Inside Sales').excluded).toBe(false);
  });

  it('does not reject an unusual title that has real ownership', () => {
    const r = a('Business Development Manager', `Own a new vertical end-to-end. Build the market from scratch, report to the founder and CEO, define pricing and strategy, launch into new markets. 6+ years of experience required. ${'x '.repeat(60)}`);
    expect(r.excluded).toBe(false);
    expect(['manager', 'lead']).toContain(r.seniority);
  });

  it('downgrades a "GTM Manager" that is really junior execution', () => {
    const r = a('GTM Manager', `Fresher welcome. 0-2 years of experience. Daily calls and cold calling with call targets, assist the team, data entry in CRM. Training will be provided. ${'filler '.repeat(30)}`);
    expect(r.seniority).toBe('junior');
    expect(r.excluded).toBe(true);
  });

  it('extracts years of experience', () => {
    expect(extractMinYears('requires 5+ years of experience in sales')).toBe(5);
    expect(extractMinYears('3-5 years experience')).toBe(3);
    expect(extractMinYears('no numbers here')).toBeNull();
  });

  it('title seniority ladder', () => {
    expect(titleSeniority('VP Growth')).toBe('head');
    expect(titleSeniority('Growth Lead')).toBe('lead');
    expect(titleSeniority('Growth Manager')).toBe('manager');
    expect(titleSeniority('Growth Intern')).toBe('intern');
  });
});

describe('opportunity scoring', () => {
  it('scores a strong Tier-1 role at a good company highly and explains it', () => {
    const r = formal('Head of Growth', GOOD_DESC, { signals: [sig('funding_series_a', { occurredAt: daysAgo(40) }), sig('hiring_commercial_leadership')] });
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(['high', 'exceptional']).toContain(r.band);
    expect(r.components.map((c) => c.key)).toEqual(['role', 'company', 'signal', 'timing', 'profile']);
    expect(r.components.every((c) => c.factors.length > 0 && c.reason)).toBe(true);
    expect(r.evidenceLevel).toBe('confirmed_open_role');
  });

  it('keeps every score within 0–100 and component sums consistent', () => {
    const r = formal('Head of Growth', GOOD_DESC, { signals: [sig('funding_series_a'), sig('hiring_commercial_leadership'), sig('founder_hiring_intent'), sig('market_expansion'), sig('product_launch'), sig('new_vertical')] });
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.score).toBeGreaterThanOrEqual(0);
    const sum = r.components.reduce((a, c) => a + c.points, 0);
    expect(Math.abs(sum - r.rawTotal)).toBeLessThan(0.6);
    for (const c of r.components) expect(c.points).toBeLessThanOrEqual(c.max + 0.05);
  });

  it('caps junior roles low regardless of company quality', () => {
    const r = formal('Business Development Executive', 'Cold calling, daily calls, fresher welcome. 0-2 years.', { signals: [sig('funding_series_a')] });
    expect(r.score).toBeLessThanOrEqual(35);
    expect(r.adjustments.some((x) => x.key === 'junior' || x.key === 'excluded')).toBe(true);
  });

  it('gives a duplicate listing a zero score', () => {
    const r = formal('Head of Growth', GOOD_DESC, { dup: true });
    expect(r.score).toBe(0);
    expect(r.adjustments.some((x) => x.key === 'duplicate')).toBe(true);
  });

  it('scores a closed role as zero', () => {
    expect(formal('Head of Growth', GOOD_DESC, { status: 'closed' }).score).toBe(0);
  });

  it('penalises stale listings', () => {
    const fresh = formal('Growth Lead', GOOD_DESC, { posted: 2 });
    const stale = formal('Growth Lead', GOOD_DESC, { posted: 120 });
    expect(stale.score).toBeLessThan(fresh.score);
    expect(stale.adjustments.some((x) => x.key === 'stale')).toBe(true);
  });

  it('penalises roles outside the target geography', () => {
    const r = formal('Head of Growth', GOOD_DESC, { location: { inTarget: false, remoteIndia: false } });
    expect(r.adjustments.some((x) => x.key === 'location')).toBe(true);
    expect(r.score).toBeLessThanOrEqual(55);
  });

  it('a single negative signal lowers but does not zero the score, and is explained with confidence', () => {
    const base = formal('Head of Growth', GOOD_DESC, { signals: [sig('hiring_commercial_leadership')] });
    const hit = formal('Head of Growth', GOOD_DESC, { signals: [sig('hiring_commercial_leadership'), sig('layoffs', { confidence: 0.7, occurredAt: daysAgo(20) })] });
    expect(hit.score).toBeLessThan(base.score);
    expect(hit.score).toBeGreaterThan(40);
    const line = hit.adjustments.find((x) => x.key === 'neg_layoffs')!;
    expect(line.reason).toMatch(/confidence 70%/);
  });

  it('old negative signals matter less', () => {
    const recent = formal('Head of Growth', GOOD_DESC, { signals: [sig('layoffs', { occurredAt: daysAgo(10) })] });
    const old = formal('Head of Growth', GOOD_DESC, { signals: [sig('layoffs', { occurredAt: daysAgo(300) })] });
    expect(old.score).toBeGreaterThanOrEqual(recent.score);
  });

  it('applies a low-confidence adjustment when data is thin', () => {
    const r = formal('Growth Lead', '', { company: { categories: [], text: '', stage: 'unknown', funding: [], investors: [], employeeCount: null, stabilityScore: null } });
    expect(r.confidenceLevel).not.toBe('high');
    expect(r.score).toBeLessThan(70);
  });

  it('weights are configurable and normalised to 100', () => {
    const w = effectiveWeights({ role: 60, company: 10, signal: 10, timing: 10, profile: 10 });
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(100);
    expect(w.role).toBeCloseTo(60);
    const w2 = effectiveWeights({ role: 3, company: 3, signal: 3, timing: 3, profile: 3 });
    expect(w2.role).toBeCloseTo(20);
  });

  it('bands match the spec', () => {
    expect([95, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(bandFor)).toEqual(['exceptional', 'exceptional', 'high', 'high', 'worth_pursuing', 'worth_pursuing', 'monitor', 'monitor', 'low', 'low']);
  });

  it('proactive opportunities are capped by their evidence level', () => {
    const mk = (level: 'explicit_hiring_intent' | 'strong_inferred' | 'speculative') => {
      const comp = goodCompany(); const fit = scoreCompanyFit(comp, S.targeting, S.profile, NOW);
      return scoreOpportunity({
        kind: 'proactive', now: NOW, scoring: S.scoring, targeting: S.targeting,
        company: { ...fit, stabilityScore: 78, hqCountry: 'India' },
        profile: alignProfile(comp.text, S.profile), signals: [sig('funding_series_a')],
        proactive: { evidenceLevel: level, hasGtmLeader: false, evidenceReason: 'test' },
      });
    };
    const e = mk('explicit_hiring_intent'), s = mk('strong_inferred'), sp = mk('speculative');
    expect(e.score).toBeGreaterThan(s.score);
    expect(s.score).toBeGreaterThan(sp.score);
    expect(sp.evidenceLevel).toBe('speculative');
  });
});

describe('company fit + stability', () => {
  it('treats missing data as neutral and lowers confidence rather than inventing facts', () => {
    const r = scoreCompanyFit(goodCompany({ categories: [], text: '', stage: 'unknown', funding: [], investors: [], employeeCount: null, stabilityScore: null }), S.targeting, S.profile, NOW);
    expect(r.unknown.length).toBeGreaterThanOrEqual(4);
    expect(r.confidence).toBeLessThan(0.6);
    expect(r.ratio).toBeGreaterThan(0.2);
    expect(r.ratio).toBeLessThan(0.65);
  });

  it('does not reward funding alone: credible investors matter, unfunded unknowns do not score as strong', () => {
    const credible = scoreCompanyFit(goodCompany(), S.targeting, S.profile, NOW);
    const obscure = scoreCompanyFit(goodCompany({ investors: ['Random Angel'], funding: [{ round: 'seed', announcedOn: daysAgo(10), investors: ['Random Angel'], verified: false }] }), S.targeting, S.profile, NOW);
    expect(credible.ratio).toBeGreaterThan(obscure.ratio);
  });

  it('stability: shutdown overrides everything, layoffs reduce it with explanation', () => {
    expect(assessStability({ stage: 'series_a', status: 'shut_down', funding: [], signals: [], openRoleCount: 0 }, NOW).score).toBe(0);
    const base = assessStability({ stage: 'series_a', status: 'operating', funding: [{ announcedOn: daysAgo(100) }], signals: [], openRoleCount: 2 }, NOW);
    const hit = assessStability({ stage: 'series_a', status: 'operating', funding: [{ announcedOn: daysAgo(100) }], signals: [sig('layoffs', { occurredAt: daysAgo(15) })], openRoleCount: 2 }, NOW);
    expect(hit.score).toBeLessThan(base.score);
    expect(hit.assessment).toMatch(/Layoffs/);
  });

  it('stability with no data stays near neutral with low confidence', () => {
    const r = assessStability({ stage: 'unknown', status: 'unknown', funding: [], signals: [], openRoleCount: 0 }, NOW);
    expect(r.score).toBeGreaterThanOrEqual(45);
    expect(r.score).toBeLessThanOrEqual(65);
    expect(r.confidence).toBeLessThanOrEqual(0.3);
    expect(r.assessment).toMatch(/unknown/i);
  });

  it('profile alignment reflects overlap', () => {
    const hi = alignProfile('GTM outbound pipeline founder b2b saas demo negotiation commercial revenue', S.profile, { founderFacingCue: 1 });
    const lo = alignProfile('Operate machinery in a factory', S.profile);
    expect(hi.ratio).toBeGreaterThan(lo.ratio + 0.3);
  });
});

describe('proactive evidence classification', () => {
  it('never claims hiring without evidence', () => {
    expect(classifyProactiveEvidence([], 120, NOW).level).toBeNull();
    expect(classifyProactiveEvidence([sig('funding_series_a')], 120, NOW).level).toBe('speculative');
  });
  it('funding + expansion is strong inferred', () => {
    expect(classifyProactiveEvidence([sig('funding_series_a'), sig('market_expansion')], 120, NOW).level).toBe('strong_inferred');
  });
  it('explicit founder hiring intent is explicit', () => {
    expect(classifyProactiveEvidence([sig('founder_hiring_intent', { evidenceLevel: 'explicit_hiring_intent' })], 120, NOW).level).toBe('explicit_hiring_intent');
  });
  it('ignores signals outside the window and low-confidence ones', () => {
    expect(classifyProactiveEvidence([sig('funding_series_a', { occurredAt: daysAgo(400) })], 120, NOW).level).toBeNull();
    expect(classifyProactiveEvidence([sig('product_launch', { confidence: 0.2 })], 120, NOW).level).toBeNull();
  });
});
