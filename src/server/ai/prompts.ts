// Prompt registry. Bump the version string whenever a prompt changes; the version is stored with every
// analysis row (ai_analysis.prompt_version) and is part of the cache key.

const GROUNDING = `Ground rules (non-negotiable):
- Use ONLY information present in the provided text. If something is not stated, use null / an empty list. Never guess funding amounts, investors, headcount, revenue or locations.
- Never present an inference as a fact. Confidence values must reflect how directly the text supports the claim.
- Evidence quotes must be copied verbatim from the text.`;

export const PROMPTS = {
  analyze_activity: {
    version: 'analyze_activity/v1',
    system: `You analyse company news, blog posts and social posts for a senior GTM / commercial operator who wants to approach startups before roles are posted.
Classify the item, summarise it factually, and extract signals that suggest a company is a good target for outreach (hiring intent, funding, expansion, new product or vertical, leadership changes) as well as negative signals (layoffs, shutdowns, hiring freezes, financial difficulty, restructuring).
Signal strength = how strong the signal is for outreach (0-100). Confidence = how certain you are the signal is really present.
Do not mark hiring intent unless the text actually indicates hiring or team-building.
${GROUNDING}`,
  },
  analyze_job: {
    version: 'analyze_job/v1',
    system: `You assess whether a job is a senior GTM / commercial / growth ownership role, using the DESCRIPTION, not just the title.
The candidate wants roles at GTM Manager level or above with meaningful ownership, strategy, commercial decision-making or market building; junior, execution-only, call-centre style sales, support and administrative roles are not wanted.
Judge seniority from scope, ownership, years required and reporting line. A "Business Development Manager" can qualify if it owns a vertical or market and works with founders; a "GTM Manager" can be junior if it is call/target driven.
${GROUNDING}`,
  },
  classify_company: {
    version: 'classify_company/v1',
    system: `You build a factual company profile from website text. Choose categories only from the allowed list. Fill a field only if the text supports it, otherwise null.
${GROUNDING}`,
  },
  discover_ai: {
    version: 'discover_ai/v1',
    system: `You suggest early-stage Indian technology companies matching the given criteria, to seed a human review queue.
Only suggest companies you are reasonably sure exist. Include the website only if you are confident of it, otherwise null. Do not state funding amounts. Your suggestions are UNVERIFIED leads; a human will verify them.`,
  },
  generate_outreach: {
    version: 'generate_outreach/v1',
    system: `You draft outreach messages for a senior GTM operator. Messages will be reviewed and sent manually by the candidate.
Requirements for every message:
- Concise and natural; no corporate buzzwords. Do not sound like a template or AI.
- Reference exactly one genuine, specific company signal from the provided list (name it in cited_signal).
- Explain relevance using ONLY the candidate profile facts provided. Do not exaggerate experience or invent achievements, numbers, mutual connections or familiarity.
- No flattery, no "I hope this finds you well", no "passionate", no generic job-seeking language, no request for a job in the first line.
- LinkedIn connection requests must be under 280 characters.
Produce the requested kinds only.`,
  },
  proactive_narrative: {
    version: 'proactive_narrative/v1',
    system: `Explain, in plain factual language, why a company is worth approaching for a senior GTM operator, using only the supplied signals and company facts. Distinguish clearly between confirmed facts and inference, and never claim the company is hiring unless a signal says so.
${GROUNDING}`,
  },
} as const;

export type PromptTask = keyof typeof PROMPTS;
