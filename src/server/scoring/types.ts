import type { Seniority, EvidenceLevel, Band } from '../domain';

/** Structured assessment of a role. Produced by the heuristic classifier or by the AI classifier (same shape). */
export interface RoleAssessment {
  source: 'heuristic' | 'ai';
  tier: 1 | 2 | 3 | null;
  /** Is the role's FUNCTION commercial/growth (gtm), unclear (adjacent) or clearly something else (other: legal, engineering, design, HR …)? */
  domain?: 'gtm' | 'adjacent' | 'other';
  matchedTitle: string | null;
  seniority: Seniority;
  excluded: boolean;
  exclusionReason: string | null;
  /** 0..1 cues derived from the description (not the title). */
  cues: { ownership: number; gtm: number; building: number; founderFacing: number; junior: number };
  minYears: number | null;
  /** Did we have a usable description? Without one, cue-based points are neutral and confidence is reduced. */
  hasDescription: boolean;
  confidence: number; // 0..1
  reasons: string[];
  concerns: string[];
  skills: string[];
  summary?: string;
  whyFits?: string;
  recommendedAction?: string;
}

export interface SignalInput {
  id?: string;
  type: string;
  group: string;
  polarity: 'positive' | 'negative';
  evidenceLevel: EvidenceLevel;
  strength: number;   // 0..100
  confidence: number; // 0..1
  occurredAt: Date | string;
  summary?: string;
}

export interface FactorLine { label: string; points: number; max?: number; note?: string }

export interface ScoreComponent {
  key: 'role' | 'company' | 'signal' | 'timing' | 'profile';
  label: string;
  points: number; // rounded to 1 decimal
  max: number;    // effective weight
  reason: string;
  factors: FactorLine[];
}

export interface ScoreAdjustment { key: string; label: string; points: number; reason: string }

export interface ScoreResult {
  score: number; // integer 0..100
  band: Band;
  confidence: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  evidenceLevel: EvidenceLevel;
  components: ScoreComponent[];
  adjustments: ScoreAdjustment[];
  cap: { value: number; reason: string } | null;
  weights: Record<string, number>;
  modelVersion: string;
  rawTotal: number;
}

export const SCORING_MODEL_VERSION = 'opp-score/1.0';
