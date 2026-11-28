import { sql } from '../db';
import { SETTINGS_SCHEMAS, defaultSettings, type AllSettings, type SettingsKey } from '../settings-schema';

export const DEFAULT_CATEGORIES: { name: string; tier: 'primary' | 'secondary'; keywords: string[] }[] = [
  { name: 'MarTech', tier: 'primary', keywords: ['martech', 'marketing technology', 'marketing platform', 'campaign'] },
  { name: 'AdTech', tier: 'primary', keywords: ['adtech', 'advertising technology', 'ad network', 'programmatic', 'retail media'] },
  { name: 'AI SaaS', tier: 'primary', keywords: ['ai-powered', 'generative ai', 'llm', 'machine learning', 'ai platform', 'copilot'] },
  { name: 'B2B SaaS', tier: 'primary', keywords: ['b2b saas', 'saas', 'software as a service', 'enterprise software'] },
  { name: 'Sales Tech', tier: 'primary', keywords: ['sales tech', 'sales enablement', 'sales intelligence', 'sales automation', 'lead generation'] },
  { name: 'GTM Tech', tier: 'primary', keywords: ['gtm', 'go-to-market', 'revenue operations', 'outbound'] },
  { name: 'Marketing Automation', tier: 'primary', keywords: ['marketing automation', 'email marketing', 'whatsapp marketing', 'engagement platform'] },
  { name: 'Marketing Analytics', tier: 'primary', keywords: ['marketing analytics', 'attribution', 'marketing intelligence'] },
  { name: 'Customer Intelligence', tier: 'primary', keywords: ['customer intelligence', 'customer data platform', 'cdp', 'customer insights'] },
  { name: 'CRM', tier: 'primary', keywords: ['crm', 'customer relationship'] },
  { name: 'Revenue Intelligence', tier: 'primary', keywords: ['revenue intelligence', 'revenue analytics', 'conversation intelligence'] },
  { name: 'Demand Generation', tier: 'primary', keywords: ['demand generation', 'demand gen', 'abm', 'account-based'] },
  { name: 'E-commerce Tech', tier: 'primary', keywords: ['ecommerce', 'e-commerce', 'online store', 'storefront', 'marketplace seller'] },
  { name: 'Commerce Enablement', tier: 'primary', keywords: ['commerce enablement', 'commerce platform', 'checkout', 'retail enablement'] },
  { name: 'Retail Tech', tier: 'primary', keywords: ['retail technology', 'retail tech', 'point of sale', 'omnichannel'] },
  { name: 'Quick Commerce Tech', tier: 'primary', keywords: ['quick commerce', 'q-commerce', 'quick-commerce', 'dark store', 'instamart', 'blinkit', 'zepto'] },
  { name: 'D2C Enablement', tier: 'primary', keywords: ['d2c', 'direct-to-consumer', 'direct to consumer', 'dtc brands'] },
  { name: 'Business Intelligence', tier: 'primary', keywords: ['business intelligence', 'bi platform', 'dashboards', 'analytics platform'] },
  { name: 'Data & Analytics', tier: 'primary', keywords: ['data platform', 'analytics', 'data infrastructure', 'data engineering'] },
  { name: 'AI Agents', tier: 'primary', keywords: ['ai agent', 'agentic', 'autonomous agent', 'voice ai', 'ai assistant for business'] },
  { name: 'FinTech', tier: 'secondary', keywords: ['fintech', 'payments', 'lending', 'neobank', 'banking'] },
  { name: 'HR Tech', tier: 'secondary', keywords: ['hr tech', 'hrtech', 'recruitment platform', 'payroll', 'talent'] },
  { name: 'Logistics Tech', tier: 'secondary', keywords: ['logistics', 'freight', 'last mile', '3pl', 'fulfilment', 'fulfillment'] },
  { name: 'Supply Chain Tech', tier: 'secondary', keywords: ['supply chain', 'procurement', 'inventory management'] },
  { name: 'Consumer Tech', tier: 'secondary', keywords: ['consumer app', 'consumer technology', 'consumer internet'] },
  { name: 'Enterprise AI', tier: 'secondary', keywords: ['enterprise ai', 'ai for enterprises', 'foundation model'] },
  { name: 'Vertical SaaS', tier: 'secondary', keywords: ['vertical saas', 'saas for restaurants', 'saas for pharma', 'saas for healthcare'] },
];

let cache: { at: number; value: AllSettings } | null = null;

export async function getSettings(): Promise<AllSettings> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const rows = await sql()`select key, value from app_settings`;
  const out = defaultSettings() as unknown as Record<string, unknown>;
  for (const r of rows) {
    const schema = SETTINGS_SCHEMAS[r.key as SettingsKey];
    if (!schema) continue;
    const parsed = schema.safeParse(r.value);
    if (parsed.success) out[r.key as string] = parsed.data;
  }
  cache = { at: Date.now(), value: out as unknown as AllSettings };
  return cache.value;
}

export function invalidateSettingsCache() { cache = null; }

export async function updateSettings<K extends SettingsKey>(key: K, value: unknown): Promise<AllSettings[K]> {
  const parsed = SETTINGS_SCHEMAS[key].parse(value) as AllSettings[K];
  await sql()`insert into app_settings (key, value) values (${key}, ${sql().json(parsed as never)})
              on conflict (key) do update set value = excluded.value, updated_at = now()`;
  invalidateSettingsCache();
  return parsed;
}

export async function getSettingRow<T>(key: string): Promise<T | null> {
  const [r] = await sql()`select value from app_settings where key = ${key}`;
  return (r?.value as T) ?? null;
}
export async function putSettingRow(key: string, value: unknown) {
  await sql()`insert into app_settings (key, value) values (${key}, ${sql().json(value as never)})
              on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

/** Seeds editable taxonomy (idempotent). Does NOT create any companies, jobs or activity. */
export async function seedTaxonomy() {
  const db = sql();
  for (const [i, c] of DEFAULT_CATEGORIES.entries()) {
    const slug = c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    await db`insert into categories (name, slug, tier, keywords, sort_order) values (${c.name}, ${slug}, ${c.tier}, ${c.keywords}, ${i})
             on conflict (slug) do nothing`;
  }
  for (const [name, color] of [['Priority targets', '#6366f1'], ['Companies to contact', '#10b981'], ['Founder-led', '#f59e0b'], ['Funded startups', '#0ea5e9']] as const) {
    await db`insert into company_lists (name, color) values (${name}, ${color}) on conflict (name) do nothing`;
  }
}
