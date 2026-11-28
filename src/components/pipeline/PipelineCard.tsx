'use client';
import clsx from 'clsx';
import { CalendarClock, MessageSquareText } from 'lucide-react';
import Link from 'next/link';
import { Badge, Select } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { fmtDate } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

/** Stage order and labels (matches PIPELINE_STAGES on the server). */
export const PIPELINE_STAGE_ORDER = ['identified', 'shortlisted', 'contact_identified', 'outreach_drafted', 'contacted', 'replied', 'conversation', 'interview', 'offer', 'rejected', 'closed', 'not_pursuing'] as const;
export type PipelineStageId = (typeof PIPELINE_STAGE_ORDER)[number];
export const PIPELINE_STAGE_LABEL: Record<string, string> = {
  identified: 'Identified', shortlisted: 'Shortlisted', contact_identified: 'Contact identified', outreach_drafted: 'Outreach drafted', contacted: 'Contacted', replied: 'Replied',
  conversation: 'Conversation', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', closed: 'Closed', not_pursuing: 'Not pursuing',
};
/** Stages where a follow-up date still matters. */
export const ACTIVE_PIPELINE_STAGES = new Set(['identified', 'shortlisted', 'contact_identified', 'outreach_drafted', 'contacted', 'replied', 'conversation', 'interview', 'offer']);

export const daysIn = (d?: string | null) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)) : 0);
export function followUpState(r: Row): 'none' | 'overdue' | 'today' | 'upcoming' {
  if (!r.next_follow_up_at || !ACTIVE_PIPELINE_STAGES.has(r.stage)) return 'none';
  const t = new Date(r.next_follow_up_at).getTime();
  const now = Date.now();
  if (t <= now) return new Date(r.next_follow_up_at).toDateString() === new Date().toDateString() ? 'today' : 'overdue';
  return 'upcoming';
}

export function StageSelect({ value, onChange, label, disabled, className }: { value: string; onChange: (s: string) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <Select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={clsx('h-7 text-xs', className)}>
      {PIPELINE_STAGE_ORDER.map((s) => <option key={s} value={s}>{PIPELINE_STAGE_LABEL[s]}</option>)}
    </Select>
  );
}

export function PipelineCard({ record: r, onOpen, onMove, moving, draggable = true }: { record: Row; onOpen: (r: Row) => void; onMove: (r: Row, stage: string) => void; moving?: boolean; draggable?: boolean }) {
  const fu = followUpState(r);
  const days = daysIn(r.stage_changed_at);
  return (
    <div draggable={draggable && !moving} onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; }}
      className={clsx('rounded-md border bg-surface p-2.5 text-xs shadow-sm', fu === 'overdue' || fu === 'today' ? 'border-warn/50' : 'border-line', moving && 'opacity-60')} data-testid="pipeline-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/companies/${r.company_id}`} className="block truncate text-[13px] font-medium hover:text-accent hover:underline">{r.company_name}</Link>
          <button type="button" onClick={() => onOpen(r)} className="mt-0.5 block max-w-full truncate text-left text-muted hover:text-fg hover:underline" aria-label={`Open ${r.company_name}${r.role_title ? ` — ${r.role_title}` : ''}`}>{r.role_title || 'No role title'}</button>
        </div>
        <ScoreBadge score={r.score} size="sm" />
      </div>
      <div className="mt-1.5 space-y-0.5 text-muted">
        <div className="truncate">{r.contact_name ? <>{r.contact_name}{r.contact_title ? <span className="text-faint"> · {r.contact_title}</span> : null}</> : <span className="text-faint">No contact yet</span>}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {r.source && <span className="truncate" title={r.source}>{r.source}</span>}
          <span className="tabular text-faint" title={`In this stage since ${fmtDate(r.stage_changed_at)}`}>{days === 0 ? 'today' : `${days}d in stage`}</span>
          {r.outreach_count > 0 && <span className="inline-flex items-center gap-0.5 text-faint" title={`${r.outreach_count} outreach draft(s) for this company`}><MessageSquareText className="size-3" aria-hidden />{r.outreach_count}</span>}
        </div>
      </div>
      {r.next_follow_up_at && (
        <div className="mt-1.5 flex items-center gap-1">
          <Badge tone={fu === 'overdue' ? 'bad' : fu === 'today' ? 'warn' : 'neutral'}>
            <CalendarClock className="size-3" aria-hidden />{fu === 'overdue' ? 'Overdue' : fu === 'today' ? 'Due today' : 'Follow up'} · {fmtDate(r.next_follow_up_at)}
          </Badge>
        </div>
      )}
      <div className="mt-2"><StageSelect label={`Move ${r.company_name} to stage`} value={r.stage} disabled={moving} onChange={(s) => onMove(r, s)} /></div>
    </div>
  );
}
