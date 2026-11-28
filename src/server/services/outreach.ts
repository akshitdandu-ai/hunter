import { sql, type Sql } from '../db';
import { OUTREACH_KINDS, SIGNAL_BY_TYPE, type OutreachKind } from '../domain';
import { outreachSchema } from '../ai/schemas';
import { signalPhrase, templateOutreach, validateOutreach, type OutreachContext } from '../ai/outreach';
import { runAi } from './ai';
import { getSettings } from './settings';

export interface GenerateResult { messages: Record<string, any>[]; generator: 'ai' | 'template'; signalUsed: { id: string | null; type: string; summary: string } | null; note?: string }

/**
 * Drafts outreach for an opportunity. Drafts are stored with status 'draft' and are NEVER sent by the system — the user reviews,
 * copies and marks them sent by hand. Every draft cites a real signal and is run through guardrails.
 */
export async function generateOutreach(opportunityId: string, opts: { contactId?: string | null; kinds?: OutreachKind[] } = {}, db: Sql = sql()): Promise<GenerateResult> {
  const [o] = await db`select o.*, c.name as company_name, j.title as job_title from opportunities o join companies c on c.id = o.company_id left join jobs j on j.id = o.job_id where o.id = ${opportunityId}`;
  if (!o) throw new Error('Opportunity not found');
  const settings = await getSettings();
  const kinds = opts.kinds?.length ? opts.kinds : [...OUTREACH_KINDS];
  const contactId = opts.contactId ?? o.recommended_contact_id;
  const [contact] = contactId ? await db`select id, name, title, role_category from contacts where id = ${contactId}` : [];
  const sigs = await db`select s.id, s.signal_type, s.summary, s.occurred_at, s.source_url, s.strength, s.confidence from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = ${opportunityId} and s.polarity = 'positive' order by s.strength * s.confidence desc limit 6`;
  // For a formal job the role itself is the most honest thing to reference; for proactive, the strongest company signal.
  const primary = o.job_id ? (sigs.find((s) => s.signal_type === 'open_gtm_role') ?? sigs[0]) : sigs[0];
  const sigRef = primary ? { id: primary.id as string, type: primary.signal_type as string, summary: primary.summary as string, occurredAt: primary.occurred_at, sourceUrl: primary.source_url } : { id: null, type: 'open_gtm_role', summary: o.title, occurredAt: null, sourceUrl: null };
  if (!primary && o.kind === 'proactive') throw new Error('No supporting signal on record to reference; refusing to draft a generic message.');

  const ctx: OutreachContext = {
    profile: settings.profile, company: { name: o.company_name },
    contact: contact ? { name: contact.name, title: contact.title, roleCategory: contact.role_category } : null,
    signal: sigRef, opportunity: { kind: o.kind, roleTitle: o.job_title },
  };
  const templ = templateOutreach(ctx, kinds);

  const res = await runAi({
    task: 'generate_outreach', targetType: 'outreach', targetId: opportunityId, schema: outreachSchema, tier: 'quality', maxTokens: 2200, cache: false,
    user: `Candidate profile (use ONLY these facts):\n- Summary: ${settings.profile.summary}\n- Experience: ${settings.profile.experience.join('; ')}\n- Prior companies: ${settings.profile.priorCompanies.join(', ') || 'n/a'}\n- Name: ${settings.profile.name || '(sign off without a name)'}\n\nCompany: ${o.company_name}\nOpportunity type: ${o.kind === 'formal_job' ? `Confirmed open role: ${o.job_title}` : `No formal role — evidence level: ${o.evidence_level.replace(/_/g, ' ')}`}\nRecipient: ${contact ? `${contact.name}${contact.title ? `, ${contact.title}` : ''}` : 'unknown (write for a founder/hiring manager, no name)'}\n\nGenuine company signals (cite exactly ONE by id):\n${sigs.map((s) => `- id=${s.id} | ${SIGNAL_BY_TYPE[s.signal_type]?.label ?? s.signal_type} | ${new Date(s.occurred_at).toISOString().slice(0, 10)} | ${s.summary}`).join('\n') || `- id=none | ${o.title}`}\n\nPreferred signal: ${sigRef.id ?? 'none'}\nProduce exactly these kinds: ${kinds.join(', ')}.`,
    fallback: () => ({ messages: templ.map((t) => ({ kind: t.kind, subject: t.subject, body: t.body, cited_signal: t.cited_signal })) }),
  });

  const validIds = new Set(sigs.map((s) => s.id as string));
  const out: Record<string, any>[] = [];
  const generator: 'ai' | 'template' = res.source === 'ai' ? 'ai' : 'template';
  for (const kind of kinds) {
    const fallback = templ.find((t) => t.kind === kind)!;
    let m = res.output.messages.find((x) => x.kind === kind) ?? fallback;
    let usedTemplate = generator === 'template';
    let warnings = validateOutreach(kind, m.body, { companyName: o.company_name, signalPhrase: signalPhrase(ctx) });
    // Cited signal must be real; AI output that fails guardrails is replaced by the grounded template rather than shown as-is.
    const citedOk = generator === 'template' || validIds.has(m.cited_signal) || m.cited_signal === 'none';
    if (generator === 'ai' && (!citedOk || warnings.length)) {
      const why = !citedOk ? 'cited an unknown signal' : warnings.join(' ');
      m = fallback; usedTemplate = true;
      warnings = [`AI draft was rejected by guardrails (${why}); a grounded template is shown instead.`, ...validateOutreach(kind, m.body, { companyName: o.company_name })];
    }
    const citedId = m.cited_signal && validIds.has(m.cited_signal) ? m.cited_signal : sigRef.id;
    const [row] = await db`insert into outreach_messages (company_id, opportunity_id, contact_id, kind, subject, body, signal_ids, generator, warnings, analysis_id)
      values (${o.company_id}, ${opportunityId}, ${contact?.id ?? null}, ${kind}, ${m.subject ?? null}, ${m.body}, ${citedId ? [citedId] : []}, ${usedTemplate ? 'template' : 'ai'}, ${warnings}, ${usedTemplate ? null : res.analysisId}) returning *`;
    out.push(row);
  }
  await db`update contacts set outreach_status = 'drafted' where id = ${contact?.id ?? null} and outreach_status = 'not_contacted'`;
  return { messages: out, generator, signalUsed: { id: sigRef.id, type: sigRef.type, summary: sigRef.summary }, note: res.error };
}

export async function listOutreach(f: { companyId?: string; opportunityId?: string; status?: string; limit?: number } = {}, db: Sql = sql()) {
  return db`select m.*, c.name as company_name, ct.name as contact_name, ct.title as contact_title, o.title as opportunity_title
    from outreach_messages m join companies c on c.id = m.company_id left join contacts ct on ct.id = m.contact_id left join opportunities o on o.id = m.opportunity_id
    where true ${f.companyId ? db`and m.company_id = ${f.companyId}` : db``} ${f.opportunityId ? db`and m.opportunity_id = ${f.opportunityId}` : db``} ${f.status ? db`and m.status = ${f.status}` : db``}
    order by m.created_at desc limit ${Math.min(f.limit ?? 100, 300)}`;
}

/** Edits and approvals are the user's. "sent_manually" records that the USER sent it elsewhere; nothing is transmitted. */
export async function updateOutreach(id: string, patch: { body?: string; subject?: string | null; status?: 'draft' | 'approved' | 'sent_manually' | 'discarded' }, db: Sql = sql()) {
  const [cur] = await db`select * from outreach_messages where id = ${id}`;
  if (!cur) return null;
  const body = patch.body ?? cur.body;
  const status = patch.status ?? cur.status;
  const [r] = await db`update outreach_messages set body = ${body}, subject = ${patch.subject === undefined ? cur.subject : patch.subject}, status = ${status},
    generator = ${patch.body !== undefined && patch.body !== cur.body ? 'manual' : cur.generator},
    approved_at = ${status === 'approved' && !cur.approved_at ? new Date() : cur.approved_at}, sent_at = ${status === 'sent_manually' && !cur.sent_at ? new Date() : cur.sent_at} where id = ${id} returning *`;
  if (status === 'sent_manually' && cur.status !== 'sent_manually') {
    if (cur.contact_id) await db`update contacts set outreach_status = 'contacted', last_contacted_at = now() where id = ${cur.contact_id}`;
    if (cur.opportunity_id) await db`update opportunities set status = 'contacted' where id = ${cur.opportunity_id} and status in ('new','saved','shortlisted')`;
    await db`update pipeline_records set stage = 'contacted', stage_changed_at = now() where id = ${cur.pipeline_id} and stage in ('identified','shortlisted','contact_identified','outreach_drafted')`;
  }
  return r;
}
