'use client';
import clsx from 'clsx';
import { BookmarkCheck, Bookmark, CheckCheck, ExternalLink, EyeOff, MapPin, MessageSquareShare, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { Badge, Button } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { STAGE_LABEL, fmtDate, hostOf, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

export const JOB_STATUS_LABEL: Record<string, string> = { new: 'New', saved: 'Saved', applied: 'Applied', contact_hiring_manager: 'Contact hiring manager', rejected: 'Rejected', dismissed: 'Dismissed' };
export const SOURCE_LABEL: Record<string, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', careers_page: 'Careers page', demo: 'Demo' };
export const sourceLabel = (k?: string | null) => (k ? SOURCE_LABEL[k] ?? humanize(k) : '');

export interface JobHandlers { onOpen: (job: Row) => void; onStatus: (job: Row, status: string) => void; busyId?: string | null }

export const jobLocation = (j: Row) => j.location_raw || (j.is_remote ? 'Remote' : 'Location not stated');

/** Save / applied / contact hiring manager / reject. Pressing an active status again returns the job to "new". */
export function JobActions({ job, onStatus, busy, compact }: { job: Row; onStatus: (job: Row, status: string) => void; busy?: boolean; compact?: boolean }) {
  const s: string = job.user_status;
  const toggle = (target: string) => onStatus(job, s === target ? 'new' : target);
  const btn = (target: string, label: string, icon: React.ReactNode, activeIcon?: React.ReactNode) => {
    const on = s === target;
    return (
      <Button key={target} size="sm" variant={on ? 'primary' : 'secondary'} aria-pressed={on} disabled={busy} onClick={() => toggle(target)} aria-label={compact ? `${label}: ${job.title}` : undefined} title={label}>
        {on && activeIcon ? activeIcon : icon}{!compact && label}
      </Button>
    );
  };
  const rejected = s === 'rejected' || s === 'dismissed';
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Actions for ${job.title}`}>
      {btn('saved', 'Save', <Bookmark className="size-3" />, <BookmarkCheck className="size-3" />)}
      {btn('applied', 'Applied', <CheckCheck className="size-3" />)}
      {btn('contact_hiring_manager', 'Contact hiring manager', <MessageSquareShare className="size-3" />)}
      {rejected
        ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStatus(job, 'new')} title="Restore to new" aria-label={compact ? `Restore: ${job.title}` : undefined}><Undo2 className="size-3" />{!compact && 'Restore'}</Button>
        : <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStatus(job, 'rejected')} title="Reject" aria-label={compact ? `Reject: ${job.title}` : undefined}><EyeOff className="size-3" />{!compact && 'Reject'}</Button>}
    </div>
  );
}

export function JobSourceInfo({ job }: { job: Row }) {
  return (
    <>
      <span>{sourceLabel(job.source_key)}</span>
      {job.source_count > 1 && <Badge title="The same role was listed on several boards; duplicates are merged into this one entry.">also on {job.source_count - 1} other source{job.source_count - 1 === 1 ? '' : 's'}</Badge>}
    </>
  );
}

export function JobCard({ job, onOpen, onStatus, busyId }: { job: Row } & JobHandlers) {
  const excluded = !!job.excluded;
  const industries: string[] = job.industries ?? [];
  return (
    <article className={clsx('rounded-lg border bg-surface p-3.5 transition-colors hover:border-line-strong', excluded ? 'border-dashed border-line-strong' : 'border-line')} data-testid="job-card">
      <div className="flex items-start gap-3">
        <ScoreBadge score={job.score} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/companies/${job.company_id}`} className="text-[13px] font-semibold hover:underline">{job.company_name}</Link>
            {job.company_stage && <Badge>{STAGE_LABEL[job.company_stage] ?? job.company_stage}</Badge>}
            {job.user_status !== 'new' && <Badge tone="accent">{JOB_STATUS_LABEL[job.user_status] ?? humanize(job.user_status)}</Badge>}
            {excluded && <Badge tone="warn" title={job.exclusion_reason ?? undefined}>Filtered out</Badge>}
          </div>
          <button type="button" onClick={() => onOpen(job)} className="mt-0.5 block max-w-full truncate text-left text-sm font-medium hover:text-accent">{job.title}</button>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1"><MapPin className="size-3" aria-hidden />{jobLocation(job)}</span>
            {job.seniority && job.seniority !== 'unknown' && <span>{humanize(job.seniority)}</span>}
            {industries.slice(0, 2).map((i) => <span key={i}>{i}</span>)}
            <span title={job.posted_at ? fmtDate(job.posted_at) : `First seen ${fmtDate(job.first_seen_at)}`}>{job.posted_at ? `Posted ${relTime(job.posted_at)}` : `Seen ${relTime(job.first_seen_at)}`}</span>
            <JobSourceInfo job={job} />
          </div>
        </div>
      </div>
      {excluded && job.exclusion_reason && <p className="mt-2 rounded-md bg-warn-soft px-2.5 py-1.5 text-xs text-warn">{job.exclusion_reason}</p>}
      {!excluded && job.why_fits && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted"><span className="font-medium text-fg/80">Why it fits: </span>{job.why_fits}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" onClick={() => onOpen(job)}>Details</Button>
        <JobActions job={job} onStatus={onStatus} busy={busyId === job.id} />
        {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted hover:text-accent" aria-label={`Original posting for ${job.title} on ${hostOf(job.url)} (opens in a new tab)`}>{hostOf(job.url)}<ExternalLink className="size-3" /></a>}
      </div>
    </article>
  );
}
