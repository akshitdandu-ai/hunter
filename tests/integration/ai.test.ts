import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from './setup';
import { createCompany } from '@/server/services/company';
import { upsertActivity, analyzeActivity } from '@/server/services/activity';
import { upsertJob, analyzeJob } from '@/server/services/job';
import { generateOutreach, updateOutreach, listOutreach } from '@/server/services/outreach';
import { refreshCompany } from '@/server/services/opportunity';
import { recordSignal } from '@/server/services/signal';
import { upsertContact } from '@/server/services/people';
import { updateSettings, invalidateSettingsCache } from '@/server/services/settings';
import { BatchBudget } from '@/server/services/ai';
import { GOOD_DESC } from '../unit/helpers';

useTestDb();

interface Mock { server: http.Server; calls: { url: string; headers: http.IncomingHttpHeaders; body: any }[]; respond: (req: { url: string; body: any }) => { status?: number; json: unknown } }
let mock: Mock;

async function startMock(respond: Mock['respond']) {
  const calls: Mock['calls'] = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c));
    req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      calls.push({ url: req.url!, headers: req.headers, body });
      const r = respond({ url: req.url!, body });
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  mock = { server, calls, respond };
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const anthropicReply = (input: unknown, usage = { input_tokens: 500, output_tokens: 120 }) => ({ json: { id: 'msg_1', model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id: 't1', name: 'x', input }], usage } });

beforeEach(() => { process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'sk-test'; });
afterEach(() => { mock?.server.close(); for (const k of ['AI_PROVIDER', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GEMINI_API_KEY', 'GEMINI_BASE_URL']) delete process.env[k]; process.env.AI_PROVIDER = 'heuristic'; invalidateSettingsCache(); });

async function newActivity(text: string, title = 'Acme raises funding') {
  const { id: companyId } = await createCompany({ name: 'Acme Analytics', website: 'https://acme.test', description: 'B2B SaaS analytics platform for D2C brands.', stage: 'seed', hq_city: 'Bengaluru', tracking_status: 'tracking' });
  const r = await upsertActivity({ kind: 'activity', externalId: `x-${Math.random()}`, sourceType: 'news', url: `https://news.test/${Math.random()}`, title, content: text, publishedAt: new Date(Date.now() - 86_400_000) }, companyId, 'news_rss', null);
  return { companyId, activityId: r.id };
}

describe('Anthropic provider + AIService', () => {
  it('sends a forced tool call with the zod-derived schema, parses structured output, logs prompt version/tokens/cost, and grounds quotes', async () => {
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({
      category: 'hiring', summary: 'Acme is hiring a Head of Growth.', subject_company: 'Acme Analytics', people: [{ name: 'Jane Rao', title: 'CEO' }], funding: null, location: 'Bengaluru',
      signals: [
        { type: 'hiring_growth_leadership', strength: 90, confidence: 0.85, evidence_quote: 'hiring a Head of Growth', summary: 'Hiring growth leadership' },
        { type: 'funding_series_b', strength: 95, confidence: 0.9, evidence_quote: 'raised a $40M Series B from Sequoia', summary: 'Invented funding' },
      ],
    }));
    const { activityId, companyId } = await newActivity('Acme Analytics says it is hiring a Head of Growth to build the commercial team.');
    const r = await analyzeActivity(activityId);
    expect(r?.source).toBe('ai');
    const call = mock.calls[0];
    expect(call.url).toBe('/v1/messages');
    expect(call.headers['x-api-key']).toBe('sk-test');
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.body.tool_choice).toEqual({ type: 'tool', name: 'analyze_activity' });
    expect(call.body.tools[0].input_schema.properties.signals).toBeTruthy();
    expect(call.body.system).toMatch(/ONLY information present/);
    expect(call.body.temperature).toBe(0);
    // hallucinated funding signal (quote not in source) is dropped; the grounded one is kept
    const sigs = await db`select signal_type, origin, evidence_quote from signals where company_id = ${companyId}`;
    expect(sigs.map((s) => s.signal_type)).toEqual(['hiring_growth_leadership']);
    expect(sigs[0].origin).toBe('ai');
    const [log] = await db`select * from ai_analysis where task = 'analyze_activity'`;
    expect(log).toMatchObject({ provider: 'anthropic', status: 'ok', prompt_version: 'analyze_activity/v1', tokens_in: 500, tokens_out: 120, target_type: 'activity', target_id: activityId });
    expect(Number(log.cost_usd)).toBeGreaterThan(0);
    expect((await db`select name from contacts where company_id = ${companyId}`).map((c) => c.name)).toContain('Jane Rao');
    expect((await db`select ai_summary, entities from activities where id = ${activityId}`)[0].entities.analysis_source).toBe('ai');
  });

  it('caches identical inputs (no second provider call)', async () => {
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ category: 'news', summary: 's', subject_company: null, people: [], funding: null, location: null, signals: [] }));
    const { activityId } = await newActivity('Some text that is long enough to analyse.');
    await analyzeActivity(activityId);
    await analyzeActivity(activityId);
    expect(mock.calls).toHaveLength(1);
  });

  it('falls back to rules (and logs the failure) when the model returns schema-invalid output', async () => {
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ category: 'not-a-category', summary: 5 }));
    const { activityId } = await newActivity('Acme Analytics raises $8 million in Series A led by Elevation Capital.', 'Acme Analytics raises $8 million in Series A');
    const r = await analyzeActivity(activityId);
    expect(r?.source).toBe('heuristic');
    expect(r!.signals).toBeGreaterThan(0);
    const [log] = await db`select status, error from ai_analysis`;
    expect(log.status).toBe('fallback');
    expect(log.error).toMatch(/schema validation failed/);
    expect(mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('retries 429/5xx and then succeeds', async () => {
    let n = 0;
    process.env.ANTHROPIC_BASE_URL = await startMock(() => (++n < 2 ? { status: 529, json: { error: { message: 'overloaded' } } } : anthropicReply({ category: 'news', summary: 's', subject_company: null, people: [], funding: null, location: null, signals: [] })));
    const { activityId } = await newActivity('Long enough text for analysis here.');
    expect((await analyzeActivity(activityId))?.source).toBe('ai');
    expect(mock.calls).toHaveLength(2);
  }, 20000);

  it('stops calling the model once the daily budget is spent, and respects the per-batch cap', async () => {
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ category: 'news', summary: 's', subject_company: null, people: [], funding: null, location: null, signals: [] }, { input_tokens: 2_000_000, output_tokens: 0 }));
    await updateSettings('ai', { dailyBudgetUsd: 1, maxCallsPerBatch: 40, dailyBudget: 1 });
    const a = await newActivity('First text long enough to analyse.', 'first one');
    expect((await analyzeActivity(a.activityId))?.source).toBe('ai'); // estimated cost ≈ $2 > $1 budget
    const r2 = await upsertActivity({ kind: 'activity', externalId: 'second', sourceType: 'news', url: 'https://news.test/second', title: 'second distinct title here today', content: 'Second text long enough.', publishedAt: new Date() }, a.companyId, 'news_rss', null);
    expect((await analyzeActivity(r2.id))?.source).toBe('heuristic');
    expect(mock.calls).toHaveLength(1);
    await updateSettings('ai', { dailyBudgetUsd: 0, maxCallsPerBatch: 40 }); // 0 = unlimited
    const batch = new BatchBudget(0);
    const r3 = await upsertActivity({ kind: 'activity', externalId: 'third', sourceType: 'news', url: 'https://news.test/third', title: 'third wholly different headline words', content: 'Third text long enough.', publishedAt: new Date() }, a.companyId, 'news_rss', null);
    expect((await analyzeActivity(r3.id, { batch }))?.source).toBe('heuristic');
    expect(mock.calls).toHaveLength(1);
  });

  it('works with no provider at all (rule-based) and says so', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { activityId } = await newActivity('Acme Analytics is hiring a Head of Growth to build the commercial team.', 'Acme Analytics is hiring a Head of Growth');
    const r = await analyzeActivity(activityId);
    expect(r?.source).toBe('heuristic');
    expect((await db`select entities from activities where id = ${activityId}`)[0].entities.analysis_source).toBe('heuristic');
    expect((await db`select count(*)::int as n from ai_analysis`)[0].n).toBe(0);
  });
});

describe('Gemini provider', () => {
  it('uses generateContent with JSON mode and parses the candidate text', async () => {
    delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = 'gemini'; process.env.GEMINI_API_KEY = 'g-test';
    process.env.GEMINI_BASE_URL = await startMock(() => ({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({ category: 'product_launch', summary: 'Launch.', subject_company: 'Acme Analytics', people: [], funding: null, location: null, signals: [{ type: 'product_launch', strength: 70, confidence: 0.7, evidence_quote: 'launches a new AI platform', summary: 'Launch' }] }) }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 80 } } }));
    const { activityId, companyId } = await newActivity('Acme Analytics launches a new AI platform for brands.');
    expect((await analyzeActivity(activityId))?.source).toBe('ai');
    expect(mock.calls[0].url).toMatch(/^\/v1beta\/models\/.+:generateContent$/);
    expect(mock.calls[0].headers['x-goog-api-key']).toBe('g-test');
    expect(mock.calls[0].body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0 });
    expect((await db`select signal_type from signals where company_id = ${companyId}`).map((s) => s.signal_type)).toContain('product_launch');
    expect((await db`select provider, tokens_in from ai_analysis`)[0]).toMatchObject({ provider: 'gemini', tokens_in: 300 });
  });
});

describe('AI job analysis', () => {
  it('lets the model downgrade a senior-sounding title to junior execution, which excludes it', async () => {
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ seniority: 'junior', is_junior_execution: true, ownership: 0.1, gtm_scope: 0.5, building: 0, founder_facing: 0, min_years: 1, summary: 'Call-driven role.', why_fits: 'Does not fit.', concerns: ['Target-driven calling'], skills: ['Outbound'], recommended_action: 'Skip', confidence: 0.9 }));
    const { id: cid } = await createCompany({ name: 'Acme', tracking_status: 'tracking' });
    const j = await upsertJob({ kind: 'job', externalId: 'a', title: 'Growth Lead', description: GOOD_DESC, locationRaw: 'Bengaluru', isRemote: false, url: 'https://jobs.test/a', postedAt: new Date() }, cid, 'greenhouse');
    await analyzeJob(j.id, { force: true });
    const [row] = await db`select excluded, seniority, analysis_source, concerns from jobs where id = ${j.id}`;
    expect(row).toMatchObject({ excluded: true, seniority: 'junior', analysis_source: 'ai' });
    expect(mock.calls[0].body.messages[0].content).toMatch(/Candidate profile/);
  });
});

describe('outreach', () => {
  async function proactiveOpp() {
    const { id: companyId } = await createCompany({ name: 'Acme Analytics', website: 'https://acme.test', description: 'B2B SaaS analytics platform for D2C brands, marketing analytics.', stage: 'series_a', hq_city: 'Bengaluru', tracking_status: 'tracking' });
    await upsertContact({ company_id: companyId, name: 'Jane Rao', title: 'Co-founder & CEO', profile_url: 'https://www.linkedin.com/in/jane-rao-example' });
    const s1 = await recordSignal(companyId, { type: 'funding_series_a', strength: 80, confidence: 0.85, summary: 'Raised Series A led by Elevation', sourceUrl: 'https://news.test/f', occurredAt: new Date(Date.now() - 5 * 86_400_000), origin: 'heuristic' });
    await recordSignal(companyId, { type: 'market_expansion', strength: 70, confidence: 0.7, summary: 'Expanding into the Middle East', sourceUrl: 'https://news.test/m', occurredAt: new Date(Date.now() - 3 * 86_400_000), origin: 'heuristic' });
    await refreshCompany(companyId);
    const [o] = await db`select id from opportunities where company_id = ${companyId}`;
    return { companyId, oppId: o.id as string, signalId: s1!.id };
  }

  it('drafts all six message kinds from a real signal, never fabricates familiarity, and stores them as drafts (nothing is sent)', async () => {
    delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = 'heuristic';
    const { oppId } = await proactiveOpp();
    const r = await generateOutreach(oppId);
    expect(r.generator).toBe('template');
    expect(r.messages.map((m) => m.kind).sort()).toEqual(['email', 'followup', 'founder_outreach', 'hiring_manager_outreach', 'linkedin_connection', 'linkedin_followup']);
    expect(r.messages.every((m) => m.status === 'draft' && m.sent_at === null)).toBe(true);
    const conn = r.messages.find((m) => m.kind === 'linkedin_connection')!;
    expect(conn.body.length).toBeLessThanOrEqual(300);
    expect(conn.body).toContain('Hi Jane');
    expect(conn.signal_ids).toHaveLength(1);
    for (const m of r.messages) {
      expect(m.body).toMatch(/Acme/);
      expect(m.body).not.toMatch(/hope this finds|passionate|dream job|big fan|mutual connection|as we discussed/i);
      expect(m.warnings.filter((w: string) => /familiarity|buzzword|Generic/.test(w))).toHaveLength(0);
    }
    // proactive drafts must not claim a role is open
    expect(r.messages.find((m) => m.kind === 'email')!.body).toMatch(/no assumption that you're hiring/);
    expect((await db`select outreach_status from contacts where name = 'Jane Rao'`)[0].outreach_status).toBe('drafted');
  });

  it('replaces AI drafts that break guardrails with grounded templates, and flags why', async () => {
    const { oppId, signalId } = await proactiveOpp();
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ messages: [
      { kind: 'linkedin_connection', subject: null, body: "Hi Jane, I hope this finds you well! I'm passionate about Acme and a big fan of your journey. Perfect fit for me!", cited_signal: signalId },
      { kind: 'email', subject: 'Acme', body: 'Hi Jane, congratulations to Acme on the Series A round. I have 8 years in B2B SaaS GTM and would like a conversation.', cited_signal: 'made-up-id' },
    ] }));
    const r = await generateOutreach(oppId, { kinds: ['linkedin_connection', 'email'] });
    expect(r.generator).toBe('ai');
    const conn = r.messages.find((m) => m.kind === 'linkedin_connection')!;
    expect(conn.generator).toBe('template');
    expect(conn.body).not.toMatch(/passionate|big fan/i);
    expect(conn.warnings[0]).toMatch(/rejected by guardrails/);
    const email = r.messages.find((m) => m.kind === 'email')!;
    expect(email.generator).toBe('template'); // cited an unknown signal
    expect(email.warnings[0]).toMatch(/unknown signal/);
  });

  it('accepts a clean AI draft that cites a real signal, and passes only profile facts to the model', async () => {
    const { oppId, signalId } = await proactiveOpp();
    await updateSettings('profile', { name: 'Test User' });
    process.env.ANTHROPIC_BASE_URL = await startMock(() => anthropicReply({ messages: [
      { kind: 'linkedin_connection', subject: null, body: "Hi Jane, saw Acme's Series A and the Middle East plans. I've done early-stage B2B SaaS GTM (GobbleCube, Dcluttr) and would value connecting.", cited_signal: signalId },
    ] }));
    const r = await generateOutreach(oppId, { kinds: ['linkedin_connection'] });
    expect(r.messages[0]).toMatchObject({ generator: 'ai', warnings: [] });
    const prompt = mock.calls[0].body.messages[0].content as string;
    expect(prompt).toContain('GobbleCube');
    expect(prompt).toContain(signalId);
    expect(prompt).toContain('evidence level: strong inferred');
    expect(mock.calls[0].body.model).toBe('claude-sonnet-5-5'); // quality tier for writing
  });

  it('refuses to draft a proactive message when there is no supporting signal', async () => {
    const { id: companyId } = await createCompany({ name: 'Empty Co', tracking_status: 'tracking' });
    const [o] = await db`insert into opportunities (company_id, kind, evidence_level, title, score, band, confidence, confidence_level) values (${companyId}, 'proactive', 'speculative', 'x', 60, 'monitor', 0.5, 'medium') returning id`;
    await expect(generateOutreach(o.id)).rejects.toThrow(/No supporting signal/);
  });

  it('marking a draft as sent is a manual record: updates contact + opportunity, and there is no send path', async () => {
    delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = 'heuristic';
    const { oppId } = await proactiveOpp();
    const { messages } = await generateOutreach(oppId, { kinds: ['linkedin_connection'] });
    const approved = await updateOutreach(messages[0].id, { status: 'approved', body: `${messages[0].body} Edited.` });
    expect(approved).toMatchObject({ status: 'approved', generator: 'manual' });
    expect(approved!.approved_at).not.toBeNull();
    expect(approved!.sent_at).toBeNull();
    const sent = await updateOutreach(messages[0].id, { status: 'sent_manually' });
    expect(sent!.sent_at).not.toBeNull();
    expect((await db`select outreach_status, last_contacted_at from contacts where name = 'Jane Rao'`)[0]).toMatchObject({ outreach_status: 'contacted' });
    expect((await db`select status from opportunities where id = ${oppId}`)[0].status).toBe('contacted');
    expect(await listOutreach({ opportunityId: oppId })).toHaveLength(1);
    expect((await db`select count(*)::int as n from notifications`)[0].n).toBe(0);
  });
});
