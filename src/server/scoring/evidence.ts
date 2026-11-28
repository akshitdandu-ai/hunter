import type { EvidenceLevel } from '../domain';
import type { SignalInput } from './types';
import { ageDays } from '../lib/text';

const HIRING_TYPES = new Set(['hiring_commercial_leadership', 'hiring_growth_leadership', 'hiring_chief_of_staff', 'building_sales_team', 'building_marketing_team', 'multiple_commercial_roles', 'hiring_new_market', 'founder_hiring_intent']);
const GROWTH_OR_FUNDING = (s: SignalInput) => s.group === 'growth' || s.group === 'funding' || s.group === 'leadership';

export interface EvidenceResult { level: EvidenceLevel | null; reason: string }

/**
 * Classifies how strongly a company's recent signals support "worth approaching".
 * Never returns confirmed_open_role — that is reserved for companies with a real, relevant, open job listing.
 */
export function classifyProactiveEvidence(signals: SignalInput[], windowDays: number, now = new Date()): EvidenceResult {
  const recent = signals.filter((s) => s.polarity === 'positive' && ageDays(s.occurredAt, now) <= windowDays && s.confidence >= 0.35);
  if (!recent.length) return { level: null, reason: 'No recent positive signals.' };
  const explicit = recent.find((s) => HIRING_TYPES.has(s.type) && s.evidenceLevel !== 'speculative' && s.confidence >= 0.55);
  if (explicit) return { level: 'explicit_hiring_intent', reason: `Explicit hiring intent: ${explicit.summary ?? explicit.type}` };
  const types = new Set(recent.map((s) => s.type));
  const funding = recent.some((s) => s.group === 'funding' && ageDays(s.occurredAt, now) <= 150);
  const others = recent.filter((s) => GROWTH_OR_FUNDING(s) && !(s.group === 'funding'));
  if ((funding && others.length >= 1) || types.size >= 3 || recent.some((s) => s.type === 'multiple_commercial_roles')) {
    return { level: 'strong_inferred', reason: `Multiple converging signals (${[...types].slice(0, 4).join(', ')}).` };
  }
  return { level: 'speculative', reason: `Single signal only (${[...types].join(', ')}); no hiring evidence.` };
}
