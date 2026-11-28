import { sql, type Sql } from '../db';
import { env } from '../env';
import { BAND_LABEL, SIGNAL_BY_TYPE, bandFor, type Band } from '../domain';
import { pickEmailProvider } from '../email/providers';
import { getSettings } from './settings';

export interface DigestItem {
  kind: 'job' | 'hiring_signal' | 'proactive' | 'funding_growth' | 'follow_up';
  company: string; companyId: string; opportunityId?: string | null;
  title: string; why: string; signal: string; signalDate: string | null; score: number | null; band: Band | null;
  source: { label: string; url: string | null }; action: string; evidence?: string | null;
}
export interface DigestContent {
  generatedAt: string; windowStart: string; windowEnd: string; minScore: number;
  sections: { newJobs: DigestItem[]; hiringSignals: DigestItem[]; proactive: DigestItem[]; fundingGrowth: DigestItem[] };
  actions: DigestItem[]; count: number; empty: boolean;
}

const EVIDENCE_TEXT: Record<string, string> = { explicit_hiring_intent: 'Explicit hiring intent', strong_inferred: 'Strong inferred opportunity (no open role confirmed)', speculative: 'Speculative (no evidence of hiring)', confirmed_open_role: 'Confirmed open role' };

export async function buildDigest(now = new Date(), opts: { hours?: number } = {}, db: Sql = sql()): Promise<DigestContent> {
  const s = await getSettings();
  const n = s.notifications;
  const start = new Date(+now - (opts.hours ?? 24) * 3_600_000);
  const min = n.minScore;
  const want = (t: (typeof n.alertTypes)[number]) => n.alertTypes.includes(t);
  const tracked = db`c.tracking_status in ('watchlist','tracking','priority')`;

  const jobs = want('jobs') ? await db`
    select o.id as oid, o.score, o.band, o.why_interesting, o.suggested_action, o.recommended_contact_id, j.title, j.url, j.location_raw, j.posted_at, j.first_seen_at, j.source_key, c.id as company_id, c.name as company, c.stage
    from opportunities o join jobs j on j.id = o.job_id join companies c on c.id = o.company_id
    where ${tracked} and o.kind = 'formal_job' and o.status <> 'dismissed' and j.status = 'open' and j.duplicate_of is null and not j.excluded and j.user_status = 'new'
      and j.first_seen_at >= ${start} and o.score >= ${min} order by o.score desc limit 20` : [];

  const hiring = want('hiring_signals') ? await db`
    select distinct on (s.company_id) s.id, s.signal_type, s.summary, s.occurred_at, s.source_url, s.strength, s.confidence, s.evidence_level, c.id as company_id, c.name as company, c.fit_score,
      (select max(o.score) from opportunities o where o.company_id = c.id and o.status <> 'dismissed') as best_score
    from signals s join companies c on c.id = s.company_id
    where ${tracked} and not s.dismissed and s.polarity = 'positive' and s.signal_group in ('hiring','founder') and s.origin <> 'job' and s.detected_at >= ${start} and s.confidence >= 0.55 and coalesce(c.fit_score, 0) >= 45
    order by s.company_id, s.strength * s.confidence desc` : [];

  const proactive = want('proactive') ? await db`
    select o.id as oid, o.score, o.band, o.title, o.why_interesting, o.suggested_action, o.evidence_level, o.last_signal_at, c.id as company_id, c.name as company,
      (select s.source_url from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = o.id order by s.strength * s.confidence desc limit 1) as source_url,
      (select s.signal_type from opportunity_signals os join signals s on s.id = os.signal_id where os.opportunity_id = o.id order by s.strength * s.confidence desc limit 1) as signal_type
    from opportunities o join companies c on c.id = o.company_id
    where ${tracked} and o.kind = 'proactive' and o.status in ('new','saved','shortlisted') and o.score >= ${min} and (o.first_detected_at >= ${start} or o.last_signal_at >= ${start}) order by o.score desc limit 15` : [];

  const funding = want('funding_growth') ? await db`
    select distinct on (s.company_id) s.id, s.signal_type, s.summary, s.occurred_at, s.source_url, c.id as company_id, c.name as company, c.fit_score
    from signals s join companies c on c.id = s.company_id
    where ${tracked} and not s.dismissed and s.polarity = 'positive' and s.signal_group in ('funding','growth','leadership') and s.detected_at >= ${start} and s.confidence >= 0.55 and coalesce(c.fit_score, 0) >= 55
    order by s.company_id, s.strength * s.confidence desc limit 12` : [];

  const jobItems: DigestItem[] = jobs.map((j) => ({
    kind: 'job', company: j.company, companyId: j.company_id, opportunityId: j.oid, title: j.title, why: j.why_interesting ?? 'Matches your target role level.', signal: `Open role${j.location_raw ? ` · ${j.location_raw}` : ''}`,
    signalDate: (j.posted_at ?? j.first_seen_at)?.toISOString?.() ?? null, score: j.score, band: j.band, source: { label: j.source_key, url: j.url }, action: j.suggested_action ?? 'Review and consider applying.', evidence: EVIDENCE_TEXT.confirmed_open_role,
  }));
  const hiringItems: DigestItem[] = hiring.filter((h) => !jobs.some((j) => j.company_id === h.company_id)).map((h) => ({
    kind: 'hiring_signal', company: h.company, companyId: h.company_id, title: SIGNAL_BY_TYPE[h.signal_type]?.label ?? h.signal_type, why: h.summary, signal: SIGNAL_BY_TYPE[h.signal_type]?.label ?? h.signal_type,
    signalDate: h.occurred_at?.toISOString?.() ?? null, score: h.best_score ?? null, band: h.best_score != null ? bandFor(h.best_score) : null, source: { label: 'source', url: h.source_url }, action: 'Find the right contact and review a drafted message.', evidence: EVIDENCE_TEXT[h.evidence_level] ?? null,
  }));
  const proItems: DigestItem[] = proactive.map((p) => ({
    kind: 'proactive', company: p.company, companyId: p.company_id, opportunityId: p.oid, title: p.title, why: p.why_interesting ?? '', signal: SIGNAL_BY_TYPE[p.signal_type]?.label ?? 'Converging signals',
    signalDate: p.last_signal_at?.toISOString?.() ?? null, score: p.score, band: p.band, source: { label: 'source', url: p.source_url }, action: p.suggested_action ?? 'Review and reach out.', evidence: EVIDENCE_TEXT[p.evidence_level] ?? null,
  }));
  const fundItems: DigestItem[] = funding.filter((f) => !proactive.some((p) => p.company_id === f.company_id)).slice(0, 5).map((f) => ({
    kind: 'funding_growth', company: f.company, companyId: f.company_id, title: SIGNAL_BY_TYPE[f.signal_type]?.label ?? f.signal_type, why: f.summary, signal: SIGNAL_BY_TYPE[f.signal_type]?.label ?? f.signal_type,
    signalDate: f.occurred_at?.toISOString?.() ?? null, score: null, band: null, source: { label: 'source', url: f.source_url }, action: 'Check the company and decide whether to approach.', evidence: null,
  }));

  // Follow-ups due are real actions too
  const followUps = await db`select p.id, p.role_title, p.next_follow_up_at, c.id as company_id, c.name as company from pipeline_records p join companies c on c.id = p.company_id
    where p.next_follow_up_at <= ${new Date(+now + 24 * 3_600_000)} and p.stage in ('contacted','replied','conversation','interview') order by p.next_follow_up_at limit 5`;
  const followItems: DigestItem[] = followUps.map((f) => ({ kind: 'follow_up', company: f.company, companyId: f.company_id, title: `Follow up${f.role_title ? ` — ${f.role_title}` : ''}`, why: 'A follow-up you scheduled is due.', signal: 'Pipeline', signalDate: f.next_follow_up_at?.toISOString?.() ?? null, score: null, band: null, source: { label: 'pipeline', url: null }, action: 'Send your follow-up.' }));

  // Ranked actions: best item per company, capped (never padded)
  const all = [...jobItems, ...proItems, ...hiringItems, ...fundItems.filter(() => false)];
  const bestPerCompany = new Map<string, DigestItem>();
  for (const it of all) { const cur = bestPerCompany.get(it.companyId); if (!cur || (it.score ?? 0) > (cur.score ?? 0)) bestPerCompany.set(it.companyId, it); }
  const actions = [...followItems, ...[...bestPerCompany.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))].slice(0, n.maxItems);
  const shown = new Set(actions.map((a) => a.companyId + a.kind));
  const count = new Set([...actions.map((a) => a.companyId), ...fundItems.map((f) => f.companyId)]).size;
  void shown;
  return {
    generatedAt: now.toISOString(), windowStart: start.toISOString(), windowEnd: now.toISOString(), minScore: min,
    sections: { newJobs: jobItems.slice(0, n.maxItems), hiringSignals: hiringItems.slice(0, 8), proactive: proItems.slice(0, 8), fundingGrowth: fundItems },
    actions, count, empty: actions.length === 0 && fundItems.length === 0,
  };
}

// ───────────────────────── rendering ─────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

export function renderDigest(d: DigestContent, appUrl = env.appUrl): { subject: string; html: string; text: string } {
  const subject = d.empty ? 'GTM Radar — nothing new worth your attention today' : `GTM Radar — ${d.actions.length || d.sections.fundingGrowth.length} thing${(d.actions.length || d.sections.fundingGrowth.length) === 1 ? '' : 's'} worth your attention`;
  const card = (i: DigestItem) => `<div style="border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px;margin:10px 0">
    <div style="display:flex;justify-content:space-between;gap:8px"><strong style="font-size:15px">${esc(i.company)}</strong>${i.score != null ? `<span style="font-size:12px;background:#eef2ff;color:#3730a3;border-radius:999px;padding:2px 8px">${i.score} · ${esc(BAND_LABEL[i.band!] ?? '')}</span>` : ''}</div>
    <div style="font-size:14px;margin-top:2px">${esc(i.title)}</div>
    <div style="font-size:13px;color:#4b5563;margin-top:6px">${esc(i.why)}</div>
    <div style="font-size:12px;color:#6b7280;margin-top:6px">${esc(i.signal)}${i.signalDate ? ` · ${fmtDate(i.signalDate)}` : ''}${i.evidence ? ` · ${esc(i.evidence)}` : ''}</div>
    <div style="font-size:13px;margin-top:6px"><strong>Do:</strong> ${esc(i.action)}${i.source.url ? ` · <a href="${esc(i.source.url)}">source</a>` : ''}</div></div>`;
  const section = (title: string, items: DigestItem[]) => (items.length ? `<h3 style="margin:22px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#6b7280">${title}</h3>${items.map(card).join('')}` : '');
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:0 auto;padding:20px;color:#111827">
    <h2 style="margin:0">GTM Radar</h2><div style="color:#6b7280;font-size:13px">Last 24 hours · minimum score ${d.minScore}</div>
    ${d.empty ? '<p style="margin-top:24px">Nothing cleared your bar in the last 24 hours. That is the correct answer on a quiet day — nothing was added to fill space.</p>' : ''}
    ${section('Recommended actions', d.actions)}${section('New jobs', d.sections.newJobs.filter((j) => !d.actions.some((a) => a.opportunityId && a.opportunityId === j.opportunityId)))}
    ${section('Hiring signals', d.sections.hiringSignals.filter((j) => !d.actions.some((a) => a.companyId === j.companyId)))}${section('Proactive opportunities', d.sections.proactive.filter((j) => !d.actions.some((a) => a.opportunityId && a.opportunityId === j.opportunityId)))}
    ${section('Funding & growth', d.sections.fundingGrowth)}
    <p style="margin-top:28px;font-size:13px"><a href="${esc(appUrl)}/radar">Open GTM Radar</a></p></body></html>`;
  const t = (i: DigestItem) => `- ${i.company} — ${i.title}${i.score != null ? ` [${i.score}]` : ''}\n  Why: ${i.why}\n  Signal: ${i.signal}${i.signalDate ? ` (${fmtDate(i.signalDate)})` : ''}\n  Do: ${i.action}${i.source.url ? `\n  Source: ${i.source.url}` : ''}`;
  const tsec = (title: string, items: DigestItem[]) => (items.length ? `\n${title.toUpperCase()}\n${items.map(t).join('\n')}\n` : '');
  const text = `GTM Radar — last 24 hours (min score ${d.minScore})\n${d.empty ? '\nNothing cleared your bar. Nothing was added to fill space.\n' : ''}${tsec('Recommended actions', d.actions)}${tsec('Funding & growth', d.sections.fundingGrowth)}\n${appUrl}/radar\n`;
  return { subject, html, text };
}

// ───────────────────────── sending ─────────────────────────

export async function sendEmail(m: { to: string; subject: string; html: string; text: string; kind: 'digest' | 'alert' | 'test'; payload?: unknown }, db: Sql = sql()) {
  const s = await getSettings();
  const provider = pickEmailProvider(s.notifications.provider);
  const [row] = await db`insert into notifications (kind, subject, body_html, body_text, to_address, provider, payload) values (${m.kind}, ${m.subject}, ${m.html}, ${m.text}, ${m.to || null}, ${provider?.name ?? null}, ${db.json((m.payload ?? {}) as never)}) returning id`;
  if (!m.to) { await db`update notifications set status = 'skipped', error = 'No destination email configured (Settings → Notifications).' where id = ${row.id}`; return { id: row.id, status: 'skipped' as const, error: 'No destination email configured' }; }
  if (!provider) { await db`update notifications set status = 'skipped', error = 'No email provider configured (set RESEND_API_KEY or SMTP_URL).' where id = ${row.id}`; return { id: row.id, status: 'skipped' as const, error: 'No email provider configured' }; }
  const r = await provider.send({ to: m.to, subject: m.subject, html: m.html, text: m.text });
  await db`update notifications set status = ${r.ok ? 'sent' : 'failed'}, provider_id = ${r.id ?? null}, error = ${r.error ?? null}, sent_at = ${r.ok ? new Date() : null} where id = ${row.id}`;
  return { id: row.id, status: r.ok ? ('sent' as const) : ('failed' as const), error: r.error };
}

export function localDate(d: Date, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export async function generateAndSendDigest(opts: { now?: Date; force?: boolean; send?: boolean } = {}, db: Sql = sql()) {
  const s = await getSettings();
  const now = opts.now ?? new Date();
  const date = localDate(now, s.notifications.timezone);
  if (!opts.force) {
    const [already] = await db`select id from digests where digest_date = ${date} and notification_id is not null limit 1`;
    if (already) return { digestId: already.id as string, skipped: 'already sent today', content: null as DigestContent | null, notification: null };
  }
  const content = await buildDigest(now, {}, db);
  const [dg] = await db`insert into digests (digest_date, window_start, window_end, content, item_count) values (${date}, ${content.windowStart}, ${content.windowEnd}, ${db.json(content as never)}, ${content.count}) returning id`;
  if (opts.send === false) return { digestId: dg.id as string, skipped: 'preview only', content, notification: null };
  if (content.empty && s.notifications.skipIfEmpty && !opts.force) return { digestId: dg.id as string, skipped: 'nothing relevant — digest not sent', content, notification: null };
  const r = renderDigest(content);
  const note = await sendEmail({ to: s.notifications.emailTo, subject: r.subject, html: r.html, text: r.text, kind: 'digest', payload: { digestId: dg.id, count: content.count } }, db);
  await db`update digests set notification_id = ${note.id} where id = ${dg.id}`;
  return { digestId: dg.id as string, skipped: null, content, notification: note };
}

export const listNotifications = (limit = 30, db: Sql = sql()) => db`select id, kind, subject, to_address, status, provider, error, created_at, sent_at from notifications order by created_at desc limit ${limit}`;

// ───────────────────────── instant alerts + in-app inbox ─────────────────────────

/**
 * Creates one in-app alert (and optionally one email) the first time an opportunity reaches `instantMinScore`.
 * Guards: tracked companies only, not dismissed, the role must have been first seen within 7 days (so enabling alerts never floods you
 * with the existing backlog), and `dedupe_key` guarantees an opportunity alerts exactly once.
 */
export async function notifyNewOpportunities(db: Sql = sql()): Promise<{ created: number; emailed: number }> {
  const s = await getSettings();
  const n = s.notifications;
  if (!n.instantAlerts) return { created: 0, emailed: 0 };
  const kinds = [...(n.alertTypes.includes('jobs') ? ['formal_job'] : []), ...(n.alertTypes.includes('proactive') ? ['proactive'] : [])];
  if (!kinds.length) return { created: 0, emailed: 0 };
  const rows = await db`select o.id, o.kind, o.title, o.score, o.band, o.why_interesting, o.suggested_action, o.evidence_level, c.id as company_id, c.name as company, j.title as job_title, j.url as job_url
    from opportunities o join companies c on c.id = o.company_id left join jobs j on j.id = o.job_id
    where o.score >= ${n.instantMinScore} and o.status = 'new' and o.kind = any(${kinds}) and c.tracking_status in ('watchlist','tracking','priority')
      and (o.kind = 'proactive' or (j.status = 'open' and j.duplicate_of is null and j.first_seen_at >= now() - interval '7 days'))
      and not exists (select 1 from notifications x where x.dedupe_key = 'opp:' || o.id::text)
    order by o.score desc limit 20`;
  let created = 0; let emailed = 0;
  for (const o of rows) {
    const what = o.kind === 'proactive' ? `Proactive opportunity at ${o.company}` : `${o.job_title ?? o.title} at ${o.company}`;
    const subject = `${o.score} · ${what}`;
    const text = `${o.why_interesting ?? ''}${o.suggested_action ? `\nNext: ${o.suggested_action}` : ''}`.trim();
    const [row] = await db`insert into notifications (kind, channel, subject, body_text, status, provider, dedupe_key, payload, sent_at)
      values ('alert', 'in_app', ${subject}, ${text}, 'sent', 'in_app', ${'opp:' + o.id}, ${db.json({ opportunityId: o.id, companyId: o.company_id, score: o.score, kind: o.kind, evidence: o.evidence_level } as never)}, now())
      on conflict (dedupe_key) where dedupe_key is not null do nothing returning id`;
    if (!row) continue;
    created++;
    if (n.instantEmail && n.emailTo) {
      const r = renderDigest({ generatedAt: new Date().toISOString(), windowStart: '', windowEnd: '', minScore: n.instantMinScore, empty: false, count: 1, sections: { newJobs: [], hiringSignals: [], proactive: [], fundingGrowth: [] },
        actions: [{ kind: o.kind === 'proactive' ? 'proactive' : 'job', company: o.company, companyId: o.company_id, opportunityId: o.id, title: o.job_title ?? o.title, why: o.why_interesting ?? '', signal: o.kind === 'proactive' ? 'Proactive' : 'Open role', signalDate: null, score: o.score, band: o.band, source: { label: 'source', url: o.job_url ?? null }, action: o.suggested_action ?? 'Review it.', evidence: EVIDENCE_TEXT[o.evidence_level] ?? null }] });
      const res = await sendEmail({ to: n.emailTo, subject: `GTM Radar alert — ${subject}`, html: r.html, text: r.text, kind: 'alert', payload: { opportunityId: o.id } }, db);
      if (res.status === 'sent') emailed++;
    }
  }
  return { created, emailed };
}

export async function inbox(opts: { unreadOnly?: boolean; limit?: number } = {}, db: Sql = sql()) {
  const rows = await db`select id, subject, body_text, payload, created_at, read_at from notifications where channel = 'in_app' ${opts.unreadOnly ? db`and read_at is null` : db``} order by created_at desc limit ${opts.limit ?? 30}`;
  const [{ n }] = await db`select count(*)::int as n from notifications where channel = 'in_app' and read_at is null`;
  return { items: rows, unread: n as number };
}

export async function markRead(ids: string[] | 'all', db: Sql = sql()) {
  const r = ids === 'all' ? await db`update notifications set read_at = now() where channel = 'in_app' and read_at is null` : await db`update notifications set read_at = now() where channel = 'in_app' and read_at is null and id = any(${ids})`;
  return r.count;
}
