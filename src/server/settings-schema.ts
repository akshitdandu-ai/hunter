import { z } from 'zod';
import { STAGES } from './domain';

const strList = z.array(z.string().trim().min(1)).default([]);

/** Investors treated as a credibility signal. Editable in Settings → Targeting; this is a heuristic, not a statement about any company. */
export const DEFAULT_CREDIBLE_INVESTORS = [
  'sequoia', 'peak xv', 'accel', 'elevation', 'lightspeed', 'matrix', 'z47', 'nexus', 'blume', 'stellaris', 'chiratae', 'kalaari',
  'y combinator', 'yc', 'bessemer', 'andreessen', 'a16z', 'general catalyst', 'tiger global', 'insight partners', '3one4', 'info edge',
  'prime venture', 'speciale invest', 'india quotient', 'antler', 'surge', 'together fund', 'endiya', 'venture catalysts', 'axilor',
  'ideaspring', 'firstcheque', 'omnivore', 'bertelsmann', 'qualcomm ventures', 'google', 'microsoft', 'sixth sense', 'rtp global', 'avataar',
  'rainmatter', 'inflexor', 'incubate fund', 'gradient', 'footprint', 'celesta', 'iron pillar', 'kae capital', 'mela ventures', 'jungle ventures',
];

export const profileSchema = z.object({
  name: z.string().default(''),
  headline: z.string().default('GTM / growth operator for early-stage B2B SaaS'),
  summary: z.string().default(
    'Early-stage B2B SaaS operator across GTM, growth and commercial development, including Quick Commerce technology. Built GTM processes and functions from scratch, worked directly with founders, ran outbound and lead generation, demos, negotiations and closures, and built pipeline and revenue. Prior experience includes GobbleCube and Dcluttr.',
  ),
  experience: z.array(z.string()).default([
    'Built GTM processes and functions from scratch',
    'Worked directly with founders and leadership',
    'Outbound prospecting and lead generation',
    'Identified, prospected and acquired B2B customers across multiple categories',
    'Product demonstrations, negotiations and commercial closures',
    'Built pipeline and revenue',
    'GTM strategy and execution',
    'Market research and competitive intelligence',
    'Fed customer and market feedback into product development',
    'Worked with SaaS, analytics and technology products; D2C, Quick Commerce, MarTech and commerce technology',
  ]),
  /** Keywords matched against role/company text for the Profile Alignment component. */
  skills: strList.default([
    'gtm', 'go-to-market', 'go to market', 'outbound', 'prospecting', 'lead generation', 'demand generation', 'pipeline',
    'demo', 'negotiation', 'closing', 'b2b', 'saas', 'founder', 'market research', 'competitive intelligence',
    'customer acquisition', 'sales strategy', 'commercial', 'revenue', 'partnerships', 'growth', 'pricing', 'analytics',
    'zero to one', '0 to 1', '0-1', 'from scratch', 'market expansion',
  ]),
  industries: strList.default([
    'quick commerce', 'q-commerce', 'ecommerce', 'e-commerce', 'commerce', 'd2c', 'retail', 'martech', 'marketing', 'adtech',
    'analytics', 'saas', 'ai', 'sales tech', 'crm', 'data',
  ]),
  priorCompanies: strList.default(['GobbleCube', 'Dcluttr']),
  founderFacing: z.boolean().default(true),
});

export const roleTiersSchema = z.object({
  tier1: strList.default([
    'gtm manager', 'go-to-market manager', 'go to market manager', 'gtm lead', 'head of gtm', 'gtm strategy', 'growth lead', 'head of growth',
    'commercial lead', 'business lead', 'business unit lead', 'market expansion lead', 'revenue growth lead', 'strategic growth lead',
    'director of growth', 'director gtm', 'vp growth', 'vp gtm', 'vp commercial', 'head of commercial', 'head of business',
  ]),
  tier2: strList.default([
    'chief of staff', "founder's office", 'founders office', 'founder office', 'strategic initiatives', 'business strategy', 'revenue strategy',
    'growth strategy', 'commercial strategy', 'product marketing manager', 'partnerships lead', 'strategic partnerships', 'head of partnerships',
    'business development lead', 'head of business development', 'market development lead', 'new business lead', 'expansion lead',
  ]),
  tier3: strList.default([
    'senior business development manager', 'senior growth manager', 'senior product marketing manager', 'revenue operations', 'sales strategy',
    'commercial operations', 'business operations', 'category lead', 'vertical lead', 'general manager', 'country manager', 'regional manager',
    'gtm engineer', 'ai gtm', 'business development manager', 'growth manager', 'partnerships manager', 'sales head', 'head of sales',
  ]),
  /** Titles that are excluded or heavily deprioritised (junior / execution roles). */
  exclude: strList.default([
    'sdr', 'bdr', 'sales development representative', 'business development representative', 'business development executive',
    'sales executive', 'inside sales', 'junior account executive', 'account executive', 'telecaller', 'telecalling', 'tele sales', 'telesales',
    'intern', 'internship', 'trainee', 'associate', 'customer support', 'customer service', 'support executive', 'customer success associate',
    'marketing executive', 'digital marketing executive', 'content writer', 'executive assistant', 'field sales', 'relationship manager',
    'lead generation executive', 'campaign executive',
  ]),
});

export const targetingSchema = z.object({
  geographies: z.array(z.object({ name: z.string(), aliases: z.array(z.string()).default([]), priority: z.number().min(0).max(3).default(2) })).default([
    { name: 'Bangalore', aliases: ['bengaluru', 'bangalore'], priority: 3 },
    { name: 'Gurgaon', aliases: ['gurgaon', 'gurugram'], priority: 3 },
    { name: 'Delhi NCR', aliases: ['delhi', 'new delhi', 'ncr', 'noida', 'ghaziabad', 'faridabad'], priority: 3 },
    { name: 'Mumbai', aliases: ['mumbai', 'bombay', 'navi mumbai', 'thane'], priority: 3 },
    { name: 'Hyderabad', aliases: ['hyderabad', 'secunderabad'], priority: 2 },
    { name: 'Pune', aliases: ['pune'], priority: 2 },
    { name: 'Chennai', aliases: ['chennai'], priority: 2 },
    { name: 'Other India', aliases: ['india', 'kolkata', 'ahmedabad', 'jaipur', 'kochi', 'chandigarh', 'indore', 'coimbatore'], priority: 1 },
  ]),
  /** Country gate. Roles/companies outside these countries are heavily deprioritised. */
  countries: strList.default(['India']),
  includeRemoteIndia: z.boolean().default(true),
  stages: z.array(z.enum(STAGES)).default(['pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus', 'bootstrapped']),
  /** Preferred stages get full stage credit; others get partial credit. */
  preferredStages: z.array(z.enum(STAGES)).default(['seed', 'series_a', 'series_b']),
  includeBootstrapped: z.boolean().default(true),
  roleTiers: roleTiersSchema.default(roleTiersSchema.parse({})),
  /** Auto-promote discovered companies above this fit score to 'watchlist' (never to tracking). 0 = never. */
  autoWatchlistAbove: z.number().min(0).max(100).default(0),
  /** Substrings matched (case-insensitively) against investor names for the Credibility part of company fit. */
  credibleInvestors: strList.default(DEFAULT_CREDIBLE_INVESTORS),
  discoveryQueries: strList.default([
    'B2B SaaS India Series A', 'MarTech startup India funding', 'AI SaaS startup India raises', 'AdTech startup India raises',
    'quick commerce technology startup India', 'D2C enablement SaaS India', 'sales tech startup India raises', 'commerce enablement India startup raises',
  ]),
});

export const scoringSchema = z.object({
  weights: z.object({
    role: z.number().min(0).max(100).default(30),
    company: z.number().min(0).max(100).default(25),
    signal: z.number().min(0).max(100).default(20),
    timing: z.number().min(0).max(100).default(15),
    profile: z.number().min(0).max(100).default(10),
  }).default({ role: 30, company: 25, signal: 20, timing: 15, profile: 10 }),
  /** Days after which an opportunity is considered stale and penalised. */
  staleAfterDays: z.number().min(7).max(365).default(45),
  /** A proactive opportunity must reach this score to be surfaced. */
  proactiveMinScore: z.number().min(0).max(100).default(55),
  /** How far back signals count for proactive detection. */
  signalWindowDays: z.number().min(14).max(365).default(120),
});

export const schedulesSchema = z.object({
  jobsMinutes: z.number().min(15).default(300),
  activityMinutes: z.number().min(15).default(480),
  newsMinutes: z.number().min(60).default(1440),
  discoveryMinutes: z.number().min(60).default(1440),
  recalcMinutes: z.number().min(15).default(720),
  maintenanceMinutes: z.number().min(60).default(1440),
});

export const notificationsSchema = z.object({
  digestEnabled: z.boolean().default(true),
  frequency: z.enum(['daily', 'weekdays', 'weekly']).default('daily'),
  digestTime: z.string().regex(/^\d{2}:\d{2}$/).default('08:00'),
  timezone: z.string().default('Asia/Kolkata'),
  minScore: z.number().min(0).max(100).default(70),
  alertTypes: z.array(z.enum(['jobs', 'hiring_signals', 'proactive', 'funding_growth'])).default(['jobs', 'hiring_signals', 'proactive', 'funding_growth']),
  emailTo: z.string().default(''),
  provider: z.enum(['auto', 'resend', 'smtp', 'none']).default('auto'),
  maxItems: z.number().min(1).max(15).default(12),
  /** Skip sending when nothing clears the bar (never manufacture items). */
  skipIfEmpty: z.boolean().default(true),
  /** Instant alerts: one in-app alert (and optionally an email) when an opportunity first reaches this score. */
  instantAlerts: z.boolean().default(true),
  instantMinScore: z.number().min(50).max(100).default(85),
  instantEmail: z.boolean().default(false),
});

export const aiSchema = z.object({
  /** Cap on LLM calls per ingestion/analysis batch and per day (cost control). */
  maxCallsPerBatch: z.number().min(0).max(500).default(40),
  dailyBudgetUsd: z.number().min(0).default(2),
  useAiForActivities: z.boolean().default(true),
  useAiForJobs: z.boolean().default(true),
});

export const SETTINGS_SCHEMAS = {
  profile: profileSchema,
  targeting: targetingSchema,
  scoring: scoringSchema,
  schedules: schedulesSchema,
  notifications: notificationsSchema,
  ai: aiSchema,
} as const;

export type SettingsKey = keyof typeof SETTINGS_SCHEMAS;
export type Profile = z.infer<typeof profileSchema>;
export type Targeting = z.infer<typeof targetingSchema>;
export type ScoringSettings = z.infer<typeof scoringSchema>;
export type SchedulesSettings = z.infer<typeof schedulesSchema>;
export type NotificationSettings = z.infer<typeof notificationsSchema>;
export type AiSettings = z.infer<typeof aiSchema>;
export interface AllSettings {
  profile: Profile; targeting: Targeting; scoring: ScoringSettings;
  schedules: SchedulesSettings; notifications: NotificationSettings; ai: AiSettings;
}

export function defaultSettings(): AllSettings {
  return {
    profile: profileSchema.parse({}), targeting: targetingSchema.parse({}), scoring: scoringSchema.parse({}),
    schedules: schedulesSchema.parse({}), notifications: notificationsSchema.parse({}), ai: aiSchema.parse({}),
  };
}
