import type { OutreachKind } from '../domain';
import type { Profile } from '../settings-schema';
import { truncate } from '../lib/text';

export interface OutreachContext {
  profile: Profile;
  company: { name: string };
  contact: { name: string; title?: string | null; roleCategory?: string | null } | null;
  signal: { id: string | null; type: string; summary: string; occurredAt?: Date | string | null; sourceUrl?: string | null };
  opportunity: { kind: 'formal_job' | 'proactive'; roleTitle?: string | null };
}

const firstName = (n?: string | null) => (n ? n.trim().split(/\s+/)[0] : '');

/** A short noun phrase describing the signal, written so it never overstates what we know. */
export function signalPhrase(c: OutreachContext): string {
  const co = c.company.name;
  const t = c.signal.type;
  const role = c.opportunity.roleTitle;
  if (t === 'open_gtm_role' && role) return `the ${role} role you have open`;
  if (t.startsWith('funding_')) return `${co}'s recent funding round`;
  const map: Record<string, string> = {
    product_launch: `${co}'s recent product launch`, new_vertical: `${co}'s move into a new vertical`, market_expansion: `${co}'s expansion plans`,
    customer_win: `${co}'s recent customer announcement`, partnership: `${co}'s recent partnership`, growth_milestone: `${co}'s recent growth milestone`,
    founder_hiring_intent: 'your post about hiring', hiring_commercial_leadership: 'your search for commercial leadership', hiring_growth_leadership: 'your search for growth leadership',
    hiring_chief_of_staff: 'the Chief of Staff / Founder\'s Office hiring', building_sales_team: `${co}'s plans to build out the sales team`, building_marketing_team: `${co}'s plans to build the marketing team`,
    multiple_commercial_roles: `the commercial roles ${co} has opened`, hiring_new_market: `${co}'s hiring for a new market`, new_gtm_leader: `the recent senior commercial hire at ${co}`,
    founder_expansion_intent: 'your note on expanding', founder_gtm_challenge: 'your note on the go-to-market challenge',
  };
  return map[t] ?? `the recent news about ${co}`;
}

export function experienceLine(p: Profile): string {
  const prior = p.priorCompanies.length ? ` (${p.priorCompanies.join(', ')})` : '';
  const bits = p.experience.slice(0, 3).map((e) => e.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()));
  const picked = bits[0] ?? 'worked on GTM at early-stage B2B SaaS companies';
  return `I've worked on GTM in early-stage B2B SaaS${prior}: ${picked}${bits[1] ? `, and ${bits[1]}` : ''}`;
}

export function templateOutreach(c: OutreachContext, kinds: OutreachKind[]): { kind: OutreachKind; subject: string | null; body: string; cited_signal: string }[] {
  const co = c.company.name;
  const fn = firstName(c.contact?.name);
  const hi = fn ? `Hi ${fn},` : 'Hi,';
  const sp = signalPhrase(c);
  const exp = experienceLine(c.profile);
  const cited = c.signal.id ?? c.signal.type;
  const sign = c.profile.name ? `\n\n${c.profile.name}` : '';
  const role = c.opportunity.roleTitle;
  const formal = c.opportunity.kind === 'formal_job' && role;

  const out: Record<OutreachKind, { subject: string | null; body: string }> = {
    linkedin_connection: {
      subject: null,
      body: truncate(`${hi} I came across ${sp} and wanted to connect. ${exp.split(':')[0]}; keen to follow what ${co} is building.`, 280),
    },
    linkedin_followup: {
      subject: null,
      body: `${hi} thanks for connecting. I noticed ${sp}. ${exp}. ${formal ? `I saw the ${role} opening and think the overlap is real — happy to share specifics if useful.` : `If a commercial or GTM owner is something ${co} needs at this stage, I'd be glad to compare notes.`}`,
    },
    founder_outreach: {
      subject: null,
      body: `${hi}\n\nI noticed ${sp}. ${exp}.\n\n${formal ? `I saw the ${role} role. Rather than just applying, I wanted to say directly why I think it fits: the work reads like what I've done before, with the founders close to the commercial decisions.` : `I don't know whether you're planning to add commercial ownership, so I'll keep this simple: if GTM is an area where an extra senior pair of hands would help, I'd welcome a short conversation.`}\n\nHappy to send a one-page summary of what I've done if that's useful.${sign}`,
    },
    hiring_manager_outreach: {
      subject: null,
      body: `${hi}\n\n${formal ? `I saw the ${role} opening at ${co}.` : `I've been following ${co}.`} ${exp}.\n\nI'd like to understand what you most need this role to deliver in the first six months and whether my background is relevant. Open to a short call if helpful.${sign}`,
    },
    email: {
      subject: formal ? `${role} at ${co}` : `${co} — GTM, a quick note`,
      body: `${hi}\n\nI noticed ${sp}. ${exp}.\n\n${formal ? `I'm interested in the ${role} role and would like to speak with whoever is hiring for it.` : `I'm exploring senior GTM / commercial roles at early-stage companies and wanted to reach out directly instead of waiting for an opening to be posted. I make no assumption that you're hiring — if there's a fit now or later, I'd value a short conversation.`}\n\nBest,${c.profile.name ? `\n${c.profile.name}` : ''}`,
    },
    followup: {
      subject: formal ? `Re: ${role} at ${co}` : `Re: ${co} — GTM, a quick note`,
      body: `${hi}\n\nFollowing up on my earlier note in case it got buried. I'm still interested in speaking about commercial/GTM work at ${co}. If the timing isn't right, no problem at all.${sign}`,
    },
  };
  return kinds.map((k) => ({ kind: k, ...out[k], cited_signal: cited }));
}

// ───────────────────────── guardrails ─────────────────────────

const BANNED: [RegExp, string][] = [
  [/hope (this|you).{0,20}(finds|well)/i, 'Generic opener ("hope this finds you well").'],
  [/\bpassionate\b/i, 'Uses "passionate".'],
  [/dream (job|company|role)/i, 'Uses "dream job/company".'],
  [/excited to apply|i am writing to apply|apply(ing)? for the position/i, 'Generic job-seeking language.'],
  [/perfect (fit|match)/i, 'Overclaims fit ("perfect fit").'],
  [/pick your brain/i, 'Uses "pick your brain".'],
  [/\b(synerg\w+|leverage my|results-driven|dynamic professional|team player|go-getter)\b/i, 'Corporate buzzwords.'],
  [/\b(huge|massive) (fan|admirer)\b|\blong[- ]time (follower|fan)\b|\bbig fan\b|\bi(?:'ve| have) (always )?admired\b/i, 'Fabricated familiarity / flattery.'],
  [/\bwe (met|spoke|connected) (at|on|last)\b|\bmutual (friend|connection)\b|\bas we discussed\b/i, 'Implies a prior relationship that may not exist.'],
  [/\b\d{2,3}%|\b\d+x\b|\$\s?\d|₹\s?\d/i, 'Contains a number/metric — only include figures you can substantiate.'],
];

export function validateOutreach(kind: OutreachKind, body: string, ctx: { companyName: string; signalPhrase?: string }): string[] {
  const w: string[] = [];
  for (const [re, msg] of BANNED) if (re.test(body)) w.push(msg);
  if (kind === 'linkedin_connection' && body.length > 300) w.push(`Connection note is ${body.length} characters; LinkedIn allows 300.`);
  if (!body.toLowerCase().includes(ctx.companyName.toLowerCase().split(' ')[0])) w.push('Does not mention the company by name.');
  if ((body.match(/!/g) ?? []).length > 1) w.push('Too many exclamation marks.');
  if (body.split(/\s+/).length > 220 && kind !== 'email') w.push('Longer than ~220 words; consider tightening.');
  return w;
}

// ───────────────────────── proactive narrative (non-AI) ─────────────────────────

export interface NarrativeSignal { type: string; label: string; summary: string; occurredAt: Date | string; confidence: number }

export function templateNarrative(company: string, evidence: string, signals: NarrativeSignal[], hasLeader: boolean) {
  const top = signals.slice(0, 3);
  const facts = top.map((s) => `${s.label.toLowerCase()} (${new Date(s.occurredAt).toISOString().slice(0, 10)})`).join('; ');
  const lvl = ({
    confirmed_open_role: 'There is a confirmed open role.',
    explicit_hiring_intent: 'There is explicit hiring intent in public statements, but no formal listing was found.',
    strong_inferred: 'This is an inference from converging signals — there is no evidence of an open role.',
    speculative: 'This is speculative: a single signal, with no evidence the company is hiring.',
  } as Record<string, string>)[evidence] ?? '';
  return {
    why_interesting: `${company}: ${facts || 'recent activity'}. ${lvl}${hasLeader ? ' A GTM/growth leader is already visible, which lowers the odds of a net-new leadership role.' : ' No GTM/growth leader is visible in the people we have on record (this may just mean we have not found one).'}`,
    suggested_approach: evidence === 'explicit_hiring_intent'
      ? `Reach the person who posted or announced the hiring intent directly; reference the specific statement and ask what the role should own.`
      : `Open with the specific signal rather than a request for a job; offer a short conversation about commercial/GTM ownership and avoid implying they are hiring.`,
    suggested_action: 'Identify the founder or commercial lead, then review and send a drafted message manually.',
  };
}
