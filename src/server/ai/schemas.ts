import { z } from 'zod';
import { ACTIVITY_CATEGORIES, OUTREACH_KINDS, SENIORITIES, SIGNAL_TYPES } from '../domain';

export const FUNDING_ROUNDS = ['pre_seed', 'seed', 'series_a', 'series_b', 'series_c', 'series_d_plus', 'bridge', 'debt', 'grant', 'accelerator', 'strategic', 'unknown'] as const;

export const activityAnalysisSchema = z.object({
  category: z.enum(ACTIVITY_CATEGORIES),
  summary: z.string().describe('One or two factual sentences. Only facts stated in the text.'),
  subject_company: z.string().nullable().describe('The company the item is mainly about, exactly as named in the text; null if unclear.'),
  people: z.array(z.object({ name: z.string(), title: z.string().nullable() })).default([]),
  funding: z.object({
    round: z.enum(FUNDING_ROUNDS), amount_text: z.string().nullable(), amount_usd: z.number().nullable(),
    investors: z.array(z.string()).default([]), lead_investor: z.string().nullable(),
    planned: z.boolean().optional().describe('True if the text says the company is going to raise / is in talks, not that it has raised.'),
  }).nullable(),
  location: z.string().nullable(),
  signals: z.array(z.object({
    type: z.enum(SIGNAL_TYPES as [string, ...string[]]),
    strength: z.number().min(0).max(100),
    confidence: z.number().min(0).max(1),
    evidence_quote: z.string().describe('A short VERBATIM quote from the text that supports the signal.'),
    summary: z.string(),
  })).default([]),
});
export type ActivityAnalysis = z.infer<typeof activityAnalysisSchema>;

export const jobAnalysisSchema = z.object({
  seniority: z.enum(SENIORITIES),
  is_junior_execution: z.boolean().describe('True if the role is a junior/execution role regardless of its title.'),
  ownership: z.number().min(0).max(1).describe('Strategic ownership and decision rights evidenced by the description.'),
  gtm_scope: z.number().min(0).max(1).describe('GTM / commercial / growth responsibility.'),
  building: z.number().min(0).max(1).describe('Building a market, vertical, team or function.'),
  founder_facing: z.number().min(0).max(1),
  min_years: z.number().nullable(),
  summary: z.string(),
  why_fits: z.string().describe('Why this role fits the candidate profile, referencing only facts in the job text and profile.'),
  concerns: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  recommended_action: z.string(),
  confidence: z.number().min(0).max(1),
});
export type JobAnalysis = z.infer<typeof jobAnalysisSchema>;

export const companyClassificationSchema = z.object({
  categories: z.array(z.string()).describe('Names chosen ONLY from the allowed category list.'),
  product_description: z.string().nullable(),
  business_model: z.string().nullable(),
  target_customers: z.string().nullable(),
  positioning: z.string().nullable(),
  gtm_model: z.string().nullable().describe('e.g. founder-led sales, enterprise sales, PLG — only if the text supports it.'),
  stage_hint: z.enum(['pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus', 'bootstrapped', 'unknown']),
  founded_year: z.number().nullable(),
  hq_city: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});
export type CompanyClassification = z.infer<typeof companyClassificationSchema>;

export const discoverySuggestionSchema = z.object({
  companies: z.array(z.object({
    name: z.string(), website: z.string().nullable(), one_line: z.string(), why_relevant: z.string(),
    location: z.string().nullable(), stage_hint: z.string().nullable(),
  })).max(15),
});
export type DiscoverySuggestions = z.infer<typeof discoverySuggestionSchema>;

export const outreachSchema = z.object({
  messages: z.array(z.object({
    kind: z.enum(OUTREACH_KINDS),
    subject: z.string().nullable(),
    body: z.string(),
    cited_signal: z.string().describe('The signal id or short label of the genuine company signal this message references.'),
  })),
});
export type OutreachDraft = z.infer<typeof outreachSchema>;

export const proactiveNarrativeSchema = z.object({
  why_interesting: z.string(),
  suggested_approach: z.string(),
  suggested_action: z.string(),
});
export type ProactiveNarrative = z.infer<typeof proactiveNarrativeSchema>;
