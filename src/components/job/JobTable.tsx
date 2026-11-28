'use client';
import clsx from 'clsx';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { STAGE_LABEL, fmtDate, hostOf, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import { JOB_STATUS_LABEL, JobActions, JobSourceInfo, jobLocation, type JobHandlers } from './JobCard';

export function JobTable({ jobs, onOpen, onStatus, busyId }: { jobs: Row[] } & JobHandlers) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[960px] border-collapse text-left text-xs">
        <caption className="sr-only">Jobs</caption>
        <thead>
          <tr className="border-b border-line text-[11px] font-medium uppercase tracking-wide text-muted">
            <th scope="col" className="w-12 px-3 py-2">Score</th>
            <th scope="col" className="px-3 py-2">Role</th>
            <th scope="col" className="px-3 py-2">Company</th>
            <th scope="col" className="px-3 py-2">Location</th>
            <th scope="col" className="px-3 py-2">Posted</th>
            <th scope="col" className="px-3 py-2">Source</th>
            <th scope="col" className="px-3 py-2">Status</th>
            <th scope="col" className="px-3 py-2 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {jobs.map((j) => {
            const industries: string[] = j.industries ?? [];
            return (
              <tr key={j.id} className={clsx('align-top hover:bg-surface-2', j.excluded && 'bg-warn-soft/30')} data-testid="job-row">
                <td className="px-3 py-2"><ScoreBadge score={j.score} size="sm" /></td>
                <td className="max-w-72 px-3 py-2">
                  <button type="button" onClick={() => onOpen(j)} className="block max-w-full truncate text-left text-[13px] font-medium hover:text-accent" title={j.title}>{j.title}</button>
                  <div className="mt-0.5 text-muted">{j.seniority && j.seniority !== 'unknown' ? humanize(j.seniority) : '—'}</div>
                  {j.excluded && <div className="mt-0.5 text-warn">{j.exclusion_reason ?? 'Filtered out'}</div>}
                </td>
                <td className="max-w-52 px-3 py-2">
                  <Link href={`/companies/${j.company_id}`} className="block truncate font-medium hover:underline">{j.company_name}</Link>
                  <div className="truncate text-muted">{STAGE_LABEL[j.company_stage] ?? j.company_stage}{industries.length ? ` · ${industries.slice(0, 2).join(', ')}` : ''}</div>
                </td>
                <td className="max-w-40 px-3 py-2 text-muted"><span className="block truncate" title={jobLocation(j)}>{jobLocation(j)}</span></td>
                <td className="whitespace-nowrap px-3 py-2 text-muted" title={fmtDate(j.posted_at ?? j.first_seen_at)}>{relTime(j.posted_at ?? j.first_seen_at)}</td>
                <td className="px-3 py-2 text-muted">
                  <div className="flex flex-col items-start gap-1">
                    <span className="flex flex-wrap items-center gap-1"><JobSourceInfo job={j} /></span>
                    {j.url && <a href={j.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline" aria-label={`Original posting for ${j.title} on ${hostOf(j.url)} (opens in a new tab)`}>{hostOf(j.url)}<ExternalLink className="size-3" /></a>}
                  </div>
                </td>
                <td className="px-3 py-2">{j.user_status === 'new' ? <span className="text-faint">New</span> : <Badge tone="accent">{JOB_STATUS_LABEL[j.user_status] ?? humanize(j.user_status)}</Badge>}</td>
                <td className="px-3 py-2"><div className="flex justify-end"><JobActions job={j} onStatus={onStatus} busy={busyId === j.id} compact /></div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
