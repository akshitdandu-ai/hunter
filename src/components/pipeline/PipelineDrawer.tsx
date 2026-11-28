'use client';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge, Button, Drawer, Field, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import { ErrorState, LoadingState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { OpportunityDrawer } from '@/components/opportunity/OpportunityDrawer';
import { PIPELINE_STAGE_LABEL, PIPELINE_STAGE_ORDER, StageSelect } from './PipelineCard';
import { api, qs } from '@/lib/client/api';
import { toast, useAction, useApi, useDebounced } from '@/lib/client/hooks';
import { fmtDate, fmtDateTime, humanize, relTime } from '@/lib/client/format';
import type { Page, Row } from '@/lib/client/types';

const pad = (n: number) => String(n).padStart(2, '0');
const toLocalDate = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const toLocalDT = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

interface FormState { role_title: string; contact_id: string; notes: string; source: string; outcome: string; follow_up: string; interviews: string[] }
const toForm = (r: Row): FormState => ({
  role_title: r.role_title ?? '', contact_id: r.contact_id ?? '', notes: r.notes ?? '', source: r.source ?? '', outcome: r.outcome ?? '',
  follow_up: toLocalDate(r.next_follow_up_at), interviews: ((r.interview_dates as string[] | undefined) ?? []).map(toLocalDT),
});

function eventText(e: Row): string {
  const d = e.data ?? {};
  switch (e.type) {
    case 'created': return `Added to pipeline${d.stage ? ` as ${PIPELINE_STAGE_LABEL[d.stage] ?? humanize(d.stage)}` : ''}`;
    case 'stage_change': return `Moved from ${PIPELINE_STAGE_LABEL[d.from] ?? d.from} to ${PIPELINE_STAGE_LABEL[d.to] ?? d.to}`;
    case 'note': return d.note ?? '';
    case 'follow_up': return d.at ? `Follow-up set for ${fmtDate(d.at)}` : 'Follow-up cleared';
    case 'interview': return Array.isArray(d.dates) && d.dates.length ? `Interview dates: ${d.dates.map((x: string) => fmtDateTime(x)).join('; ')}` : 'Interview dates cleared';
    case 'outcome': return `Outcome: ${d.outcome ?? ''}`;
    case 'outreach': return `Outreach: ${d.kind ? humanize(d.kind) : ''} ${d.status ? `(${humanize(d.status)})` : ''}`.trim();
    default: return humanize(e.type);
  }
}

export function PipelineDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const q = useApi<Row>(id ? `/pipeline/${id}` : null);
  const r = q.data && q.data.id === id ? q.data : undefined;
  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-2xl" title={r ? <span className="flex min-w-0 items-center gap-2"><ScoreBadge score={r.score} /><span className="truncate">{r.company_name}</span></span> : 'Pipeline record'}>
      {q.loading && !r && <LoadingState rows={5} />}
      {q.error && !r && <ErrorState error={q.error} onRetry={q.reload} />}
      {r && id && <PipelineForm key={id} rec={r} reload={q.reload} onChanged={onChanged} onClose={onClose} />}
    </Drawer>
  );
}

function PipelineForm({ rec, reload, onChanged, onClose }: { rec: Row; reload: () => Promise<void>; onChanged?: () => void; onClose: () => void }) {
  const contacts = useApi<Page>(`/contacts${qs({ company: rec.company_id, limit: 100 })}`);
  const base = toForm(rec);
  const [f, setF] = useState<FormState>(base);
  const [note, setNote] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [oppOpen, setOppOpen] = useState(false);
  const save = useAction(); const stage = useAction(); const addNote = useAction(); const del = useAction();
  const dirty = JSON.stringify(f) !== JSON.stringify(base);
  const set = (p: Partial<FormState>) => setF((x) => ({ ...x, ...p }));

  const after = async () => { await reload(); onChanged?.(); };

  const submit = () => save.run(async () => {
    const body: Row = {};
    if (f.role_title !== base.role_title) body.role_title = f.role_title.trim() || null;
    if (f.contact_id !== base.contact_id) body.contact_id = f.contact_id || null;
    if (f.notes !== base.notes) body.notes = f.notes || null;
    if (f.source !== base.source) body.source = f.source.trim() || null;
    if (f.outcome !== base.outcome) body.outcome = f.outcome.trim() || null;
    if (f.follow_up !== base.follow_up) body.next_follow_up_at = f.follow_up ? new Date(`${f.follow_up}T09:00:00`).toISOString() : null;
    if (JSON.stringify(f.interviews) !== JSON.stringify(base.interviews)) body.interview_dates = f.interviews.filter(Boolean).map((v) => new Date(v).toISOString());
    const row = await api<Row>(`/pipeline/${rec.id}`, { method: 'PATCH', body });
    setF(toForm(row));
    toast('Saved', 'success');
    await after();
  });
  const changeStage = (s: string) => stage.run(async () => { await api(`/pipeline/${rec.id}`, { method: 'PATCH', body: { stage: s } }); toast(`Moved to ${PIPELINE_STAGE_LABEL[s]}`, 'success'); await after(); });
  const postNote = () => addNote.run(async () => { await api(`/pipeline/${rec.id}/notes`, { method: 'POST', body: { note: note.trim() } }); setNote(''); toast('Note added', 'success'); await after(); });
  const remove = () => del.run(async () => { await api(`/pipeline/${rec.id}`, { method: 'DELETE' }); toast('Pipeline record deleted', 'success'); onChanged?.(); onClose(); });

  const contactRows: Row[] = contacts.data?.rows ?? [];
  const hasCurrent = !f.contact_id || contactRows.some((c) => c.id === f.contact_id);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1"><span className="text-xs font-medium text-muted">Stage</span>
          <StageSelect label="Stage" value={rec.stage} disabled={stage.pending} onChange={changeStage} className="h-8 w-48 text-[13px]" /></label>
        <span className="pb-1.5 text-xs text-muted">In this stage since {fmtDate(rec.stage_changed_at)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-3 pb-1">
          <Link href={`/companies/${rec.company_id}`} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">Company profile →</Link>
          {rec.opportunity_id && <Button size="sm" onClick={() => setOppOpen(true)}><ExternalLink className="size-3" />View opportunity</Button>}
        </div>
      </div>

      <section className="space-y-3" aria-label="Edit record">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role title"><Input value={f.role_title} onChange={(e) => set({ role_title: e.target.value })} maxLength={300} /></Field>
          <Field label="Source" hint="Where this came from, for example a job board or a referral."><Input value={f.source} onChange={(e) => set({ source: e.target.value })} maxLength={200} /></Field>
          <Field label="Contact" hint={contacts.error ? `Could not load contacts: ${contacts.error}` : contactRows.length === 0 && !contacts.loading ? 'No contacts on record for this company. Add them on the company page.' : undefined}>
            <Select value={f.contact_id} onChange={(e) => set({ contact_id: e.target.value })}>
              <option value="">No contact</option>
              {!hasCurrent && <option value={f.contact_id}>{rec.contact_id === f.contact_id && rec.contact_name ? rec.contact_name : 'Linked contact'} (not in this list)</option>}
              {contactRows.map((c) => <option key={c.id} value={c.id}>{c.name}{c.title ? ` — ${c.title}` : ''}</option>)}
            </Select>
          </Field>
          <Field label="Next follow-up date"><Input type="date" value={f.follow_up} onChange={(e) => set({ follow_up: e.target.value })} /></Field>
        </div>
        <Field label="Notes"><Textarea rows={4} value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={10000} /></Field>
        <Field label="Outcome" hint="Optional: for example offer details or the reason it ended. Adds a timeline entry when set."><Input value={f.outcome} onChange={(e) => set({ outcome: e.target.value })} maxLength={1000} /></Field>

        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-muted">Interview dates</legend>
          {f.interviews.length === 0 && <p className="text-xs text-faint">No interviews scheduled.</p>}
          {f.interviews.map((v, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <Input type="datetime-local" value={v} aria-label={`Interview ${i + 1} date and time`} onChange={(e) => set({ interviews: f.interviews.map((x, j) => (j === i ? e.target.value : x)) })} className="max-w-60" />
              <Button size="sm" variant="ghost" aria-label={`Remove interview ${i + 1}`} onClick={() => set({ interviews: f.interviews.filter((_, j) => j !== i) })}><Trash2 className="size-3.5" /></Button>
            </div>
          ))}
          <Button size="sm" onClick={() => set({ interviews: [...f.interviews, ''] })}><Plus className="size-3" />Add interview</Button>
        </fieldset>

        <div className="flex items-center gap-2">
          <Button variant="primary" loading={save.pending} disabled={!dirty} onClick={submit}>Save changes</Button>
          {dirty && <><Button onClick={() => setF(base)}>Discard</Button><span className="text-xs text-warn">Unsaved changes</span></>}
        </div>
        {save.error && <ErrorState error={save.error} />}
      </section>

      <section className="space-y-2" aria-label="Timeline">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Timeline</h3>
        <div className="flex gap-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note, for example what was discussed or what you will do next" aria-label="New timeline note" maxLength={5000} />
          <Button className="self-end" loading={addNote.pending} disabled={!note.trim()} onClick={postNote}>Add note</Button>
        </div>
        {rec.events?.length ? (
          <ol className="space-y-0 border-l border-line pl-3">
            {rec.events.map((e: Row) => (
              <li key={e.id} className="relative pb-3 last:pb-0">
                <span className="absolute -left-[17px] top-1.5 size-2 rounded-full bg-line-strong" aria-hidden />
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted"><Badge>{humanize(e.type)}</Badge><span title={fmtDateTime(e.at)}>{relTime(e.at)}</span></div>
                <p className="mt-0.5 whitespace-pre-wrap text-[13px]">{eventText(e)}</p>
              </li>
            ))}
          </ol>
        ) : <p className="text-xs text-muted">No timeline entries yet.</p>}
      </section>

      <section className="space-y-2" aria-label="Related outreach">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Related outreach drafts</h3>
        {rec.outreach?.length ? (
          <ul className="space-y-1.5">
            {rec.outreach.map((o: Row) => (
              <li key={o.id} className="rounded-md border border-line px-2.5 py-2 text-xs">
                <div className="flex items-center gap-1.5"><span className="font-medium">{humanize(o.kind)}</span><Badge tone={o.status === 'sent_manually' ? 'good' : o.status === 'approved' ? 'accent' : o.status === 'discarded' ? 'neutral' : 'warn'}>{o.status === 'sent_manually' ? 'Sent by you' : humanize(o.status)}</Badge><span className="ml-auto text-muted">{relTime(o.created_at)}</span></div>
                <p className="mt-1 line-clamp-2 text-muted">{o.preview}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted">No drafts yet. Drafts are created from an opportunity, and nothing is ever sent automatically.</p>}
        <Link href="/outreach?tab=drafts" className="text-xs text-accent hover:underline">Open all drafts →</Link>
      </section>

      <section className="border-t border-line pt-4" aria-label="Danger zone">
        {!confirmDel ? <Button variant="danger" size="sm" onClick={() => setConfirmDel(true)}><Trash2 className="size-3" />Delete record</Button> : (
          <div role="alertdialog" aria-label="Confirm delete" className="space-y-2 rounded-md border border-bad/30 bg-bad-soft p-3 text-xs text-bad">
            <p>Delete this pipeline record and its timeline? The company, contact and drafts are kept. This cannot be undone.</p>
            <div className="flex gap-2"><Button variant="danger" size="sm" loading={del.pending} onClick={remove}>Yes, delete</Button><Button size="sm" onClick={() => setConfirmDel(false)}>Cancel</Button></div>
          </div>
        )}
      </section>

      {rec.opportunity_id && <OpportunityDrawer id={oppOpen ? rec.opportunity_id : null} onClose={() => setOppOpen(false)} onChanged={() => void after()} />}
    </div>
  );
}

/** Manual "Add to pipeline": search a company, give it a role and a stage. */
export function AddToPipelineModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (rec: Row) => void }) {
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim(), 300);
  const [company, setCompany] = useState<Row | null>(null);
  const [role, setRole] = useState('');
  const [stage, setStage] = useState('identified');
  const [notes, setNotes] = useState('');
  const results = useApi<Page>(open && !company && dq.length >= 2 ? `/companies${qs({ q: dq, limit: 8 })}` : null);
  const create = useAction();
  useEffect(() => { if (open) { setSearch(''); setCompany(null); setRole(''); setStage('identified'); setNotes(''); } }, [open]);

  const submit = () => create.run(async () => {
    if (!company) return;
    const rec = await api<Row>('/pipeline', { method: 'POST', body: { company_id: company.id, role_title: role.trim() || null, stage, notes: notes.trim() || null, source: 'Added manually' } });
    toast(`Added ${company.name} to your pipeline`, 'success');
    onCreated(rec); onClose();
  });
  const rows: Row[] = dq.length >= 2 ? results.data?.rows ?? [] : [];

  return (
    <Modal open={open} onClose={onClose} title="Add to pipeline">
      <div className="space-y-3">
        {!company ? (
          <div className="space-y-2">
            <Field label="Company" hint="Search the companies you already track. To add a new company, use the Companies page first."><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Start typing a company name" autoFocus /></Field>
            {dq.length >= 2 && results.error && <ErrorState error={results.error} onRetry={results.reload} />}
            {dq.length >= 2 && !results.error && (results.loading && !results.data ? <p className="text-xs text-muted" role="status">Searching…</p>
              : rows.length === 0 ? <p className="text-xs text-muted">No tracked company matches “{dq}”. <Link href="/companies?new=1" className="text-accent hover:underline">Add it on the Companies page</Link>.</p>
              : <ul className="divide-y divide-line rounded-md border border-line">{rows.map((c) => (
                <li key={c.id}><button type="button" onClick={() => setCompany(c)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-surface-2"><span className="font-medium">{c.name}</span><span className="truncate text-xs text-muted">{c.hq_city ?? ''}</span></button></li>))}</ul>)}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-[13px]"><span><span className="text-xs text-muted">Company </span><span className="font-medium">{company.name}</span></span><Button size="sm" variant="ghost" onClick={() => setCompany(null)}>Change</Button></div>
        )}
        <Field label="Role title (optional)"><Input value={role} onChange={(e) => setRole(e.target.value)} maxLength={300} placeholder="For example Head of Growth, or leave blank for a proactive approach" /></Field>
        <Field label="Stage"><Select value={stage} onChange={(e) => setStage(e.target.value)}>{PIPELINE_STAGE_ORDER.map((s) => <option key={s} value={s}>{PIPELINE_STAGE_LABEL[s]}</option>)}</Select></Field>
        <Field label="Notes (optional)"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={10000} /></Field>
        {create.error && <ErrorState error={create.error} />}
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={create.pending} disabled={!company} onClick={submit}>Add to pipeline</Button></div>
      </div>
    </Modal>
  );
}
