import { defaultSettings } from '@/server/settings-schema';
import { alignProfile, scoreCompanyFit, type CompanyFitInput } from '@/server/scoring/company';
import { assessRoleHeuristic } from '@/server/scoring/role';
import { scoreOpportunity } from '@/server/scoring/opportunity';
import type { SignalInput } from '@/server/scoring/types';

export const S = defaultSettings();
export const NOW = new Date('2026-11-28T08:00:00Z');
export const daysAgo = (n: number) => new Date(+NOW - n * 86_400_000);

export const sig = (type: string, over: Partial<SignalInput> = {}): SignalInput => ({
  type, group: type.startsWith('funding') ? 'funding' : type.startsWith('founder') ? 'founder' : type.includes('hiring') || type.includes('building') || type.includes('multiple') ? 'hiring' : ['layoffs', 'shutdown', 'hiring_freeze', 'restructuring', 'financial_difficulty'].includes(type) ? 'negative' : 'growth',
  polarity: ['layoffs', 'shutdown', 'hiring_freeze', 'restructuring', 'financial_difficulty', 'leadership_departure'].includes(type) ? 'negative' : 'positive',
  evidenceLevel: 'strong_inferred', strength: 80, confidence: 0.8, occurredAt: daysAgo(5), summary: type, ...over,
});

export const goodCompany = (over: Partial<CompanyFitInput> = {}): CompanyFitInput => ({
  stage: 'series_a', categories: [{ name: 'B2B SaaS', tier: 'primary' }], text: 'B2B SaaS analytics platform for D2C brands and quick commerce, marketing analytics.',
  funding: [{ round: 'series_a', announcedOn: daysAgo(40), investors: ['Elevation Capital'], verified: true }], investors: ['Elevation Capital'],
  employeeCount: 60, hqCountry: 'India', status: 'operating', signals: [], stabilityScore: 78, ...over,
});

export function formal(title: string, description: string, o: { signals?: SignalInput[]; company?: Partial<CompanyFitInput>; posted?: number; location?: { inTarget: boolean; remoteIndia: boolean }; dup?: boolean; status?: 'open' | 'closed' | 'stale' } = {}) {
  const assessment = assessRoleHeuristic({ title, description }, S.targeting, S.profile);
  const comp = goodCompany({ ...o.company, signals: o.signals ?? [] });
  const fit = scoreCompanyFit(comp, S.targeting, S.profile, NOW);
  return scoreOpportunity({
    kind: 'formal_job', now: NOW, scoring: S.scoring, targeting: S.targeting,
    company: { ...fit, stabilityScore: comp.stabilityScore, hqCountry: comp.hqCountry },
    profile: alignProfile(`${title} ${description}`, S.profile, { companyText: comp.text, founderFacingCue: assessment.cues.founderFacing }),
    signals: o.signals ?? [],
    job: { assessment, postedAt: daysAgo(o.posted ?? 2), firstSeenAt: daysAgo(o.posted ?? 2), status: o.status ?? 'open', isDuplicate: !!o.dup, location: { inTarget: o.location?.inTarget ?? true, remoteIndia: o.location?.remoteIndia ?? false, priority: 3, label: 'Bangalore' } },
  });
}

export const GOOD_DESC = `We are a Series A B2B SaaS company. As Head of Growth you will own go-to-market strategy end-to-end, build the commercial function from scratch,
define pricing and positioning, launch into new markets and verticals, own the revenue pipeline and report directly to the founder and CEO. You will make strategic decisions,
lead the team, negotiate with enterprise customers and work with the leadership team. 8+ years of experience in B2B SaaS growth or commercial roles.`;
