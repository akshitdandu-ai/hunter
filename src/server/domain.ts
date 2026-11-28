// Shared vocabulary: the single source of truth for enumerations used by DB CHECKs, scoring, AI schemas and the UI.

export const STAGES = ['pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus', 'bootstrapped', 'public', 'acquired', 'unknown'] as const;
export type Stage = (typeof STAGES)[number];

export const TRACKING_STATUSES = ['pending_review', 'watchlist', 'tracking', 'priority', 'archived', 'rejected'] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

export const EVIDENCE_LEVELS = ['confirmed_open_role', 'explicit_hiring_intent', 'strong_inferred', 'speculative'] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];
export const EVIDENCE_LABEL: Record<EvidenceLevel, string> = {
  confirmed_open_role: 'Confirmed open role',
  explicit_hiring_intent: 'Explicit hiring intent',
  strong_inferred: 'Strong inferred opportunity',
  speculative: 'Speculative opportunity',
};

export const ACTIVITY_CATEGORIES = ['funding', 'hiring', 'product_launch', 'expansion', 'customer_win', 'partnership', 'leadership_change', 'acquisition', 'layoff', 'news', 'other'] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export const SOURCE_TYPES = ['news', 'blog', 'press_release', 'linkedin_post', 'linkedin_article', 'founder_post', 'job_posting', 'funding', 'website', 'manual', 'other'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type SignalGroup = 'hiring' | 'growth' | 'funding' | 'leadership' | 'founder' | 'negative';

export interface SignalDef { type: string; group: SignalGroup; polarity: 'positive' | 'negative'; label: string; points: number }

/** `points` is the base contribution (before strength × confidence) to the 20-point Signal Strength component. */
export const SIGNAL_DEFS: SignalDef[] = [
  { type: 'open_gtm_role', group: 'hiring', polarity: 'positive', label: 'Open GTM / commercial role', points: 14 },
  { type: 'hiring_commercial_leadership', group: 'hiring', polarity: 'positive', label: 'Hiring commercial leadership', points: 15 },
  { type: 'hiring_growth_leadership', group: 'hiring', polarity: 'positive', label: 'Hiring growth leadership', points: 15 },
  { type: 'hiring_chief_of_staff', group: 'hiring', polarity: 'positive', label: "Hiring Chief of Staff / Founder's Office", points: 12 },
  { type: 'building_sales_team', group: 'hiring', polarity: 'positive', label: 'Building a sales team', points: 12 },
  { type: 'building_marketing_team', group: 'hiring', polarity: 'positive', label: 'Building a marketing team', points: 10 },
  { type: 'multiple_commercial_roles', group: 'hiring', polarity: 'positive', label: 'Multiple commercial roles open', points: 13 },
  { type: 'hiring_new_market', group: 'hiring', polarity: 'positive', label: 'Hiring for a new market / vertical', points: 12 },
  { type: 'founder_hiring_intent', group: 'founder', polarity: 'positive', label: 'Founder signals hiring intent', points: 15 },
  { type: 'founder_expansion_intent', group: 'founder', polarity: 'positive', label: 'Founder signals expansion', points: 9 },
  { type: 'founder_gtm_challenge', group: 'founder', polarity: 'positive', label: 'Founder discusses GTM challenge', points: 8 },
  { type: 'funding_seed', group: 'funding', polarity: 'positive', label: 'Seed funding', points: 8 },
  { type: 'funding_series_a', group: 'funding', polarity: 'positive', label: 'Series A funding', points: 10 },
  { type: 'funding_series_b', group: 'funding', polarity: 'positive', label: 'Series B funding', points: 10 },
  { type: 'funding_series_c_plus', group: 'funding', polarity: 'positive', label: 'Series C+ funding', points: 7 },
  { type: 'funding_strategic', group: 'funding', polarity: 'positive', label: 'Strategic investment', points: 7 },
  { type: 'accelerator', group: 'funding', polarity: 'positive', label: 'Accelerator acceptance', points: 6 },
  { type: 'product_launch', group: 'growth', polarity: 'positive', label: 'Product launch', points: 8 },
  { type: 'new_vertical', group: 'growth', polarity: 'positive', label: 'New business vertical', points: 9 },
  { type: 'market_expansion', group: 'growth', polarity: 'positive', label: 'Market / geographic expansion', points: 9 },
  { type: 'customer_win', group: 'growth', polarity: 'positive', label: 'Major customer win', points: 6 },
  { type: 'partnership', group: 'growth', polarity: 'positive', label: 'Partnership', points: 6 },
  { type: 'growth_milestone', group: 'growth', polarity: 'positive', label: 'Growth milestone', points: 6 },
  { type: 'acquisition', group: 'growth', polarity: 'positive', label: 'Acquisition', points: 5 },
  { type: 'new_gtm_leader', group: 'leadership', polarity: 'positive', label: 'New GTM / commercial leader', points: 10 },
  { type: 'new_ceo', group: 'leadership', polarity: 'positive', label: 'New CEO', points: 6 },
  { type: 'leadership_change', group: 'leadership', polarity: 'positive', label: 'Leadership change', points: 5 },
  // negative signals: `points` is the penalty weight used by stability/negative adjustments
  { type: 'layoffs', group: 'negative', polarity: 'negative', label: 'Layoffs', points: 12 },
  { type: 'shutdown', group: 'negative', polarity: 'negative', label: 'Shutdown', points: 40 },
  { type: 'restructuring', group: 'negative', polarity: 'negative', label: 'Restructuring', points: 8 },
  { type: 'financial_difficulty', group: 'negative', polarity: 'negative', label: 'Financial difficulty', points: 14 },
  { type: 'leadership_departure', group: 'negative', polarity: 'negative', label: 'Major leadership departure', points: 7 },
  { type: 'hiring_freeze', group: 'negative', polarity: 'negative', label: 'Hiring freeze', points: 14 },
  { type: 'product_discontinued', group: 'negative', polarity: 'negative', label: 'Product discontinued', points: 8 },
  { type: 'funding_setback', group: 'negative', polarity: 'negative', label: 'Funding setback', points: 10 },
];
export const SIGNAL_BY_TYPE: Record<string, SignalDef> = Object.fromEntries(SIGNAL_DEFS.map((s) => [s.type, s]));
export const SIGNAL_TYPES = SIGNAL_DEFS.map((s) => s.type);

export const PIPELINE_STAGES = ['identified', 'shortlisted', 'contact_identified', 'outreach_drafted', 'contacted', 'replied', 'conversation', 'interview', 'offer', 'rejected', 'closed', 'not_pursuing'] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export const ACTIVE_STAGES: PipelineStage[] = ['identified', 'shortlisted', 'contact_identified', 'outreach_drafted', 'contacted', 'replied', 'conversation', 'interview', 'offer'];

export const OUTREACH_KINDS = ['linkedin_connection', 'linkedin_followup', 'founder_outreach', 'hiring_manager_outreach', 'email', 'followup'] as const;
export type OutreachKind = (typeof OUTREACH_KINDS)[number];

export const SENIORITIES = ['executive', 'head', 'lead', 'manager', 'senior_ic', 'ic', 'junior', 'intern', 'unknown'] as const;
export type Seniority = (typeof SENIORITIES)[number];

export type Band = 'exceptional' | 'high' | 'worth_pursuing' | 'monitor' | 'low';
export const BAND_LABEL: Record<Band, string> = {
  exceptional: 'Exceptional opportunity', high: 'High priority', worth_pursuing: 'Worth pursuing', monitor: 'Monitor', low: 'Low priority',
};
export function bandFor(score: number): Band {
  if (score >= 90) return 'exceptional';
  if (score >= 80) return 'high';
  if (score >= 70) return 'worth_pursuing';
  if (score >= 60) return 'monitor';
  return 'low';
}

export const JOB_USER_STATUSES = ['new', 'saved', 'applied', 'contact_hiring_manager', 'rejected', 'dismissed'] as const;
export const OPP_STATUSES = ['new', 'saved', 'shortlisted', 'contacted', 'dismissed'] as const;
