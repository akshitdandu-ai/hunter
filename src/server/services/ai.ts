import type { z } from 'zod';
import { sql } from '../db';
import { createLogger } from '../lib/logger';
import { sha256 } from '../lib/text';
import { getSettings } from './settings';
import { ProviderError, pickProvider, type LlmProvider } from '../ai/providers';
import { PROMPTS, type PromptTask } from '../ai/prompts';

const log = createLogger('ai');

export type AiTier = 'fast' | 'quality';
export interface AiRunOptions<T> {
  task: PromptTask;
  targetType: 'activity' | 'job' | 'company' | 'opportunity' | 'outreach' | 'discovery';
  targetId?: string | null;
  user: string;                  // the user message (already grounded / truncated by the caller)
  schema: z.ZodType<T>;
  tier?: AiTier;
  maxTokens?: number;
  /** Deterministic fallback used when no provider is configured, the budget is spent, or the model fails. */
  fallback: () => T;
  /** Optional post-validation / grounding of model output; throw to trigger fallback. */
  refine?: (out: T) => T;
  /** Counts against the per-batch call cap. */
  batch?: BatchBudget;
  cache?: boolean;
}

export interface AiResult<T> { output: T; source: 'ai' | 'heuristic'; provider: string; model: string | null; analysisId: string | null; cached: boolean; error?: string }

export class BatchBudget {
  used = 0;
  constructor(public max: number) {}
  take() { if (this.used >= this.max) return false; this.used++; return true; }
}

// Rough per-million-token price estimates (USD) used only for the soft daily budget. Override with AI_PRICE_IN / AI_PRICE_OUT.
const priceIn = () => Number(process.env.AI_PRICE_IN ?? 1);
const priceOut = () => Number(process.env.AI_PRICE_OUT ?? 5);
export const estimateCost = (tin: number, tout: number) => (tin * priceIn() + tout * priceOut()) / 1e6;

async function spentToday(): Promise<number> {
  const [r] = await sql()`select coalesce(sum(cost_usd), 0)::float as c from ai_analysis where created_at >= date_trunc('day', now()) and provider <> 'heuristic'`;
  return Number(r.c);
}

export function aiStatus() {
  const p = pickProvider();
  return { provider: p?.name ?? 'heuristic', configured: !!p, models: p?.defaultModels() ?? null };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function callWithRetry<T>(provider: LlmProvider, opts: AiRunOptions<T>, model: string) {
  const prompt = PROMPTS[opts.task];
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await provider.complete({ system: prompt.system, user: opts.user, schema: opts.schema, schemaName: opts.task, model, maxTokens: opts.maxTokens ?? 1800 });
      const parsed = opts.schema.safeParse(res.json);
      if (!parsed.success) throw new ProviderError(`schema validation failed: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, 200, attempt < 1);
      return { res, value: parsed.data as T };
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof ProviderError ? e.retryable : false;
      if (!retryable || attempt === 2) break;
      await sleep(500 * 2 ** attempt + Math.random() * 250);
    }
  }
  throw lastErr;
}

/**
 * Single entry point for every AI task. Order: cache → provider (with retries, schema validation, grounding) → heuristic fallback.
 * Every provider call is logged in ai_analysis with prompt version, tokens and estimated cost.
 */
export async function runAi<T>(opts: AiRunOptions<T>): Promise<AiResult<T>> {
  const prompt = PROMPTS[opts.task];
  const inputHash = sha256(`${prompt.version}\n${opts.user}`);
  const settings = await getSettings();
  const provider = pickProvider();
  const heuristic = (error?: string): AiResult<T> => ({ output: opts.fallback(), source: 'heuristic', provider: 'heuristic', model: null, analysisId: null, cached: false, error });

  if (!provider) return heuristic();

  if (opts.cache !== false) {
    const [hit] = await sql()`select id, output, model from ai_analysis where task = ${opts.task} and prompt_version = ${prompt.version} and input_hash = ${inputHash} and status = 'ok' and provider = ${provider.name} order by created_at desc limit 1`;
    if (hit) {
      const parsed = opts.schema.safeParse(hit.output);
      if (parsed.success) return { output: parsed.data as T, source: 'ai', provider: provider.name, model: hit.model, analysisId: hit.id, cached: true };
    }
  }

  if (opts.batch && !opts.batch.take()) return heuristic('batch AI call cap reached');
  if (settings.ai.dailyBudgetUsd > 0 && (await spentToday()) >= settings.ai.dailyBudgetUsd) return heuristic('daily AI budget reached');

  const models = provider.defaultModels();
  const model = (opts.tier ?? 'fast') === 'quality' ? models.quality : models.fast;
  const t0 = Date.now();
  try {
    const { res, value } = await callWithRetry(provider, opts, model);
    const out = opts.refine ? opts.refine(value) : value;
    const [row] = await sql()`insert into ai_analysis (target_type, target_id, task, provider, model, prompt_version, input_hash, output, tokens_in, tokens_out, cost_usd, latency_ms, status)
      values (${opts.targetType}, ${opts.targetId ?? null}, ${opts.task}, ${provider.name}, ${res.model}, ${prompt.version}, ${inputHash}, ${sql().json(out as never)}, ${res.tokensIn}, ${res.tokensOut}, ${estimateCost(res.tokensIn, res.tokensOut)}, ${Date.now() - t0}, 'ok') returning id`;
    return { output: out, source: 'ai', provider: provider.name, model: res.model, analysisId: row.id, cached: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warn('AI task failed; using heuristic fallback', { task: opts.task, error: msg });
    const fb = opts.fallback();
    const [row] = await sql()`insert into ai_analysis (target_type, target_id, task, provider, model, prompt_version, input_hash, output, latency_ms, status, error)
      values (${opts.targetType}, ${opts.targetId ?? null}, ${opts.task}, ${provider.name}, ${model}, ${prompt.version}, ${inputHash}, ${sql().json(fb as never)}, ${Date.now() - t0}, 'fallback', ${msg.slice(0, 500)}) returning id`;
    return { output: fb, source: 'heuristic', provider: provider.name, model, analysisId: row.id, cached: false, error: msg };
  }
}
