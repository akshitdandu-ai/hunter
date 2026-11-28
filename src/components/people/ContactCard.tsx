'use client';
import clsx from 'clsx';
import { ExternalLink, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Input, Select, Textarea } from '@/components/ui/primitives';
import { STAGE_LABEL, fmtDate, hostOf, humanize, pct } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

export const RELATIONSHIP_STATUSES = ['none', 'follows', 'connected', 'warm', 'close'];
export const OUTREACH_STATUSES = ['not_contacted', 'drafted', 'contacted', 'replied', 'in_conversation', 'closed'];
export const ROLE_CATEGORIES = ['founder', 'ceo', 'coo', 'head_gtm', 'head_growth', 'head_marketing', 'chief_of_staff', 'commercial_lead', 'bu_lead', 'hiring_manager', 'recruiter', 'other'];
export const roleLabel = (r: string) => ({ ceo: 'CEO', coo: 'COO', head_gtm: 'Head of GTM', bu_lead: 'Business-unit lead' } as Record<string, string>)[r] ?? humanize(r);

export interface ContactCardProps {
  contact: Row;
  onPatch: (contact: Row, patch: Record<string, unknown>) => Promise<boolean>;
  onDelete: (contact: Row) => Promise<void>;
  highlight?: boolean;
}

function Provenance({ c }: { c: Row }) {
  if (c.provenance === 'extracted') {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Badge tone="info" title="This name and title were found in a source we collected. Verify before relying on it.">Found in a source</Badge>
        {c.source_url && <a href={c.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-accent hover:underline" aria-label={`Source for ${c.name} on ${hostOf(c.source_url)} (opens in a new tab)`}>{hostOf(c.source_url) || 'source'}<ExternalLink className="size-3" aria-hidden /></a>}
      </span>
    );
  }
  if (c.provenance === 'ai_inferred') {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Badge tone="warn" title="Suggested by the AI from context. Not verified.">AI-inferred{c.confidence != null ? ` · ${pct(c.confidence)}` : ''}</Badge>
        {c.source_url && <a href={c.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-accent hover:underline" aria-label={`Source for ${c.name} on ${hostOf(c.source_url)} (opens in a new tab)`}>{hostOf(c.source_url) || 'source'}<ExternalLink className="size-3" aria-hidden /></a>}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge tone="good" title="Entered by you">Added by you</Badge>
      {c.source_url && <a href={c.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-accent hover:underline" aria-label={`Source for ${c.name} on ${hostOf(c.source_url)} (opens in a new tab)`}>{hostOf(c.source_url) || 'source'}<ExternalLink className="size-3" aria-hidden /></a>}
    </span>
  );
}

export function ContactCard({ contact: c, onPatch, onDelete, highlight }: ContactCardProps) {
  const [notes, setNotes] = useState<string>(c.notes ?? '');
  const [savedNotes, setSavedNotes] = useState<string>(c.notes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty = notes !== savedNotes;

  const saveNotes = async () => {
    setSavingNotes(true);
    const ok = await onPatch(c, { notes: notes.trim() || null });
    setSavingNotes(false);
    if (ok) { setSavedNotes(notes); }
  };
  const remove = async () => { setDeleting(true); await onDelete(c); setDeleting(false); setConfirming(false); };

  return (
    <article id={`contact-${c.id}`} className={clsx('rounded-lg border bg-surface p-3.5', highlight ? 'border-accent ring-1 ring-accent' : 'border-line')} data-testid="contact-card">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-sm font-semibold">{c.name}</h3>
            {c.is_leadership && <Badge tone="accent">Leadership</Badge>}
            <Badge>{roleLabel(c.role_category)}</Badge>
          </div>
          <div className="mt-0.5 text-xs text-muted">
            {c.title || 'Title not known'}
            {c.company_id && <> · <Link href={`/companies/${c.company_id}`} className="font-medium text-fg hover:underline">{c.company_name}</Link>{c.company_stage ? <span> ({STAGE_LABEL[c.company_stage] ?? c.company_stage})</span> : null}</>}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Provenance c={c} />
          {c.profile_url && <a href={c.profile_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline" aria-label={`Profile of ${c.name} on ${hostOf(c.profile_url)} (opens in a new tab)`}>Profile<ExternalLink className="size-3" aria-hidden /></a>}
        </div>
      </div>

      {c.why_relevant && <p className="mt-2 text-[13px] leading-relaxed text-fg/90"><span className="font-medium text-muted">Why relevant: </span>{c.why_relevant}</p>}

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <label className="space-y-1 text-xs"><span className="font-medium text-muted">Relationship</span>
          <Select value={c.relationship_status} onChange={(e) => void onPatch(c, { relationship_status: e.target.value })}>{RELATIONSHIP_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted">Outreach</span>
          <Select value={c.outreach_status} onChange={(e) => void onPatch(c, { outreach_status: e.target.value })}>{OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></label>
        <label className="space-y-1 text-xs"><span className="font-medium text-muted">Last contacted{c.last_contacted_at ? ` · ${fmtDate(c.last_contacted_at)}` : ''}</span>
          <Input type="date" value={c.last_contacted_at ? String(c.last_contacted_at).slice(0, 10) : ''} max={new Date().toISOString().slice(0, 10)} onChange={(e) => void onPatch(c, { last_contacted_at: e.target.value ? new Date(`${e.target.value}T12:00:00`).toISOString() : null })} /></label>
      </div>

      <div className="mt-2">
        <label className="space-y-1 text-xs"><span className="font-medium text-muted">Notes</span>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} placeholder="Private notes, e.g. how you know them" /></label>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {dirty && <><Button size="sm" variant="primary" loading={savingNotes} onClick={saveNotes}>Save notes</Button><Button size="sm" variant="ghost" onClick={() => setNotes(savedNotes)}>Discard</Button></>}
          <div className="ml-auto flex items-center gap-1.5">
            {confirming ? (
              <>
                <span className="text-xs text-bad">Delete {c.name}?</span>
                <Button size="sm" variant="danger" loading={deleting} onClick={remove}>Confirm delete</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
              </>
            ) : <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Delete ${c.name}`}><Trash2 className="size-3" />Delete</Button>}
          </div>
        </div>
      </div>
    </article>
  );
}
