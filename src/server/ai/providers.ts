import { z } from 'zod';
import { env } from '../env';

export interface CompletionRequest {
  system: string;
  user: string;
  schema: z.ZodType;
  schemaName: string;
  model: string;
  maxTokens: number;
  signal?: AbortSignal;
}
export interface CompletionResult { json: unknown; tokensIn: number; tokensOut: number; model: string }

export interface LlmProvider {
  name: 'anthropic' | 'gemini';
  available(): boolean;
  defaultModels(): { fast: string; quality: string };
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export class ProviderError extends Error {
  constructor(message: string, public status?: number, public retryable = false) { super(message); }
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new ProviderError(`network error: ${e instanceof Error ? e.message : e}`, undefined, true);
  }
  const text = await res.text();
  if (!res.ok) throw new ProviderError(`HTTP ${res.status}: ${text.slice(0, 300)}`, res.status, res.status === 429 || res.status >= 500 || res.status === 408);
  try { return JSON.parse(text); } catch { throw new ProviderError('non-JSON response from provider', res.status, true); }
}

export const anthropicProvider: LlmProvider = {
  name: 'anthropic',
  available: () => !!env.anthropicKey,
  defaultModels: () => ({ fast: env.aiModelFast || 'claude-haiku-5-5', quality: env.aiModelQuality || 'claude-sonnet-5-5' }),
  async complete(req) {
    const base = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';
    // Structured output via a forced tool call whose input_schema is the zod schema.
    const data = await post(`${base}/v1/messages`, { 'x-api-key': env.anthropicKey, 'anthropic-version': '2023-06-01' }, {
      model: req.model, max_tokens: req.maxTokens, temperature: 0, system: req.system,
      messages: [{ role: 'user', content: req.user }],
      tools: [{ name: req.schemaName, description: 'Return the structured result.', input_schema: jsonSchemaOf(req.schema) }],
      tool_choice: { type: 'tool', name: req.schemaName },
    }, req.signal);
    const block = (data.content ?? []).find((b: { type: string }) => b.type === 'tool_use');
    if (!block) throw new ProviderError('model returned no structured output', 200, true);
    return { json: block.input, tokensIn: data.usage?.input_tokens ?? 0, tokensOut: data.usage?.output_tokens ?? 0, model: data.model ?? req.model };
  },
};

export const geminiProvider: LlmProvider = {
  name: 'gemini',
  available: () => !!env.geminiKey,
  defaultModels: () => ({ fast: env.aiModelFast || 'gemini-2.5-flash', quality: env.aiModelQuality || 'gemini-2.5-pro' }),
  async complete(req) {
    const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
    const schemaText = JSON.stringify(jsonSchemaOf(req.schema));
    const data = await post(`${base}/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, { 'x-goog-api-key': env.geminiKey }, {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: `${req.user}\n\nRespond with ONLY a JSON object matching this JSON Schema:\n${schemaText}` }] }],
      generationConfig: { temperature: 0, maxOutputTokens: req.maxTokens, responseMimeType: 'application/json' },
    }, req.signal);
    const text: string | undefined = data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('');
    if (!text) throw new ProviderError('model returned no content', 200, true);
    let json: unknown;
    try { json = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new ProviderError('model returned invalid JSON', 200, true); }
    return { json, tokensIn: data.usageMetadata?.promptTokenCount ?? 0, tokensOut: data.usageMetadata?.candidatesTokenCount ?? 0, model: req.model };
  },
};

export function pickProvider(): LlmProvider | null {
  const want = env.aiProvider;
  if (want === 'heuristic' || want === 'none') return null;
  if (want === 'anthropic') return anthropicProvider.available() ? anthropicProvider : null;
  if (want === 'gemini') return geminiProvider.available() ? geminiProvider : null;
  if (anthropicProvider.available()) return anthropicProvider;
  if (geminiProvider.available()) return geminiProvider;
  return null;
}
