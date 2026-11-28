'use client';
import { Check, Copy, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { toast, useAction } from '@/lib/client/hooks';
import { humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

const KIND: Record<string, string> = { linkedin_connection: 'LinkedIn connection request', linkedin_followup: 'LinkedIn follow-up', founder_outreach: 'Founder outreach', hiring_manager_outreach: 'Hiring manager outreach', email: 'Email draft', followup: 'Follow-up message' };

/** A single editable draft. Nothing here sends anything: "Mark as sent" only records that YOU sent it elsewhere. */
export function OutreachDraftCard({ draft, onChange }: { draft: Row; onChange?: () => void }) {
  const [body, setBody] = useState<string>(draft.body);
  const [editing, setEditing] = useState(false);
  const act = useAction();
  const patch = (p: Row) => act.run(async () => { await api(`/outreach/${draft.id}`, { method: 'PATCH', body: p }); onChange?.(); });
  const copy = async () => { await navigator.clipboard.writeText(`${draft.subject ? `Subject: ${draft.subject}\n\n` : ''}${body}`).catch(() => null); toast('Copied to clipboard', 'success'); };
  const tone = draft.status === 'sent_manually' ? 'good' : draft.status === 'approved' ? 'accent' : draft.status === 'discarded' ? 'neutral' : 'warn';
  return (
    <div className="rounded-md border border-line bg-surface p-3" data-testid="outreach-draft">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-medium">{KIND[draft.kind] ?? humanize(draft.kind)}</span>
        <Badge tone={tone}>{draft.status === 'sent_manually' ? 'Sent by you' : humanize(draft.status)}</Badge>
        <Badge title={draft.generator === 'ai' ? 'Written by the AI model, passed guardrails' : draft.generator === 'manual' ? 'Edited by you' : 'Rule-based template (no AI used)'}>{draft.generator === 'ai' ? 'AI draft' : draft.generator === 'manual' ? 'Edited' : 'Template'}</Badge>
        <span className="ml-auto text-[11px] text-muted">{relTime(draft.created_at)}</span>
      </div>
      {draft.subject && <div className="mb-1 text-xs text-muted">Subject: <span className="text-fg">{draft.subject}</span></div>}
      {editing ? <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={7} aria-label="Edit draft" /> : <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{body}</p>}
      {draft.kind === 'linkedin_connection' && <div className={`mt-1 text-[11px] tabular ${body.length > 300 ? 'text-bad' : 'text-muted'}`}>{body.length}/300 characters</div>}
      {draft.warnings?.length > 0 && <ul className="mt-2 space-y-0.5 rounded-md bg-warn-soft px-2 py-1.5 text-[11px] text-warn">{draft.warnings.map((w: string, i: number) => <li key={i}>⚠ {w}</li>)}</ul>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="sm" onClick={copy}><Copy className="size-3" />Copy</Button>
        {editing ? <Button size="sm" variant="primary" loading={act.pending} onClick={async () => { await patch({ body }); setEditing(false); }}><Check className="size-3" />Save edit</Button> : <Button size="sm" onClick={() => setEditing(true)}><Pencil className="size-3" />Edit</Button>}
        {draft.status === 'draft' && <Button size="sm" onClick={() => patch({ status: 'approved' })}>Approve</Button>}
        {draft.status !== 'sent_manually' && <Button size="sm" variant="secondary" onClick={() => patch({ status: 'sent_manually' })} title="Records that you sent this yourself (nothing is transmitted by this app)">Mark as sent by me</Button>}
        {draft.status !== 'discarded' && <Button size="sm" variant="ghost" onClick={() => patch({ status: 'discarded' })}><Trash2 className="size-3" />Discard</Button>}
      </div>
    </div>
  );
}
