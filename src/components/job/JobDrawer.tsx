'use client';
import { ExternalLink, Target } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Drawer } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { ScoreBreakdown } from '@/components/common/ScoreBreakdown';
import { OpportunityDrawer } from '@/components/opportunity/OpportunityDrawer';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import { STAGE_LABEL, fmtDate, hostOf, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import { JOB_STATUS_LABEL, JobActions, jobLocation, sourceLabel } from './JobCard';

const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{children}</h3>;

/** Full job detail: original posting, merged sources, description, summary (labelled AI or rule-based), score breakdown and the linked opportunity. */
export function JobDrawer({ id, onClose, onStatusChanged }: { id: string | null; onClose: () => void; onStatusChanged?: (jobId: string, status: string) => void }) {
  const q = useApi<Row>(id ? `/jobs/${id}` : null);
  const [oppId, setOppId] = useState<string | null>(null);
  const act = useAction();
  const j = q.data && q.data.id === id ? q.data : undefined;

  const setStatus = (job: Row, status: string) => act.run(async () => {
    await api(`/jobs/${job.id}`, { method: 'PATCH', body: { status } });
    toast(`Marked ${JOB_STATUS_LABEL[status]?.toLowerCase() ?? status}`, 'success');
    await q.reload();
    onStatusChanged?.(job.id, status);
  });

  const breakdown = j ? (j.opportunity?.breakdown ?? j.score_breakdown) : null;
  const score: number | null | undefined = j ? (j.opportunity?.score ?? j.score) : null;
  const summaryLabel = j?.analysis_source === 'ai' ? 'AI summary' : 'Rule-based summary';
  const sightings: Row[] = j?.sightings ?? [];
  const skills: string[] = j?.relevant_skills ?? [];
  const concerns: string[] = j?.concerns ?? [];

  return (
    <>
      <Drawer open={!!id} onClose={onClose} width="max-w-2xl" title={j ? <span className="flex items-center gap-2"><ScoreBadge score={score} band={j.opportunity?.band} /><span className="truncate">{j.company_name}</span></span> : 'Job'}>
        {q.loading && !j && <LoadingState rows={5} />}
        {q.error && !j && <ErrorState error={q.error} onRetry={q.reload} />}
        {j && (
          <div className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                {j.company_stage && <Badge>{STAGE_LABEL[j.company_stage] ?? j.company_stage}</Badge>}
                {j.seniority && j.seniority !== 'unknown' && <Badge tone="accent">{humanize(j.seniority)}</Badge>}
                {j.employment_type && <Badge>{humanize(j.employment_type)}</Badge>}
                {j.department && <Badge>{j.department}</Badge>}
                {j.excluded && <Badge tone="warn">Filtered out</Badge>}
                {j.status === 'closed' && <Badge tone="bad">Listing closed</Badge>}
                {j.user_status !== 'new' && <Badge tone="info">{JOB_STATUS_LABEL[j.user_status] ?? humanize(j.user_status)}</Badge>}
              </div>
              <h2 className="mt-2 text-base font-semibold">{j.title}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <Link href={`/companies/${j.company_id}`} className="font-medium text-fg hover:underline">{j.company_name}</Link>
                <span>{jobLocation(j)}</span>
                <span title={j.posted_at ? fmtDate(j.posted_at) : undefined}>{j.posted_at ? `Posted ${fmtDate(j.posted_at)} (${relTime(j.posted_at)})` : `First seen ${fmtDate(j.first_seen_at)} — posting date not published`}</span>
              </div>
              {j.url && <a href={j.url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-xs text-accent hover:underline">Original posting ({hostOf(j.url)})<ExternalLink className="size-3" aria-hidden /></a>}
              {j.apply_url && j.apply_url !== j.url && <a href={j.apply_url} target="_blank" rel="noopener noreferrer" className="ml-3 inline-flex items-center gap-1 text-xs text-accent hover:underline">Apply link ({hostOf(j.apply_url)})<ExternalLink className="size-3" aria-hidden /></a>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <JobActions job={j} onStatus={setStatus} busy={act.pending} />
              {j.opportunity && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setOppId(j.opportunity.id)}><Target className="size-3.5" />Open opportunity &amp; outreach</Button>}
            </div>
            {!j.opportunity && <p className="text-[11px] text-muted">{j.excluded ? 'No opportunity was created because this role is filtered out.' : 'No opportunity exists for this job yet (it is created when the company is scored).'}</p>}

            {j.excluded && (
              <div className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
                <span className="font-medium">Why it is filtered out: </span>{j.exclusion_reason ?? 'Excluded by your targeting rules.'}
                <span className="block text-warn/80">Junior and execution-level roles are hidden by default. You can still view them with &quot;Show filtered-out&quot; on the Jobs page.</span>
              </div>
            )}

            {(j.ai_summary || j.why_fits || j.recommended_action) && (
              <div className="space-y-3 text-[13px] leading-relaxed">
                {j.ai_summary && <div><H>{summaryLabel}</H><p>{j.ai_summary}</p>{j.analysis_source !== 'ai' && <p className="mt-0.5 text-[11px] text-faint">Generated by rules, not by an AI model — treat it as a snippet of the posting, not an assessment.</p>}</div>}
                {j.why_fits && <div><H>Why it fits</H><p>{j.why_fits}</p></div>}
                {concerns.length > 0 && <div><H>Concerns</H><ul className="list-disc pl-4 text-warn">{concerns.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
                {j.recommended_action && <div><H>Recommended action</H><p>{j.recommended_action}</p></div>}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <H>Seniority assessment</H>
                <p className="text-[13px]">{j.seniority && j.seniority !== 'unknown' ? humanize(j.seniority) : 'Could not be determined'}{j.role_tier ? <span className="text-muted"> · role tier {j.role_tier}</span> : null}</p>
                {j.analysis?.minYears != null && <p className="text-xs text-muted">Asks for {j.analysis.minYears}+ years</p>}
              </div>
              <div>
                <H>Relevant skills</H>
                {skills.length ? <div className="flex flex-wrap gap-1">{skills.map((s) => <Badge key={s}>{s}</Badge>)}</div> : <p className="text-xs text-muted">None identified.</p>}
              </div>
            </div>

            <div>
              <H>Fit score</H>
              {breakdown?.components && score !== null && score !== undefined
                ? <ScoreBreakdown breakdown={breakdown} score={score} />
                : <p className="text-xs text-muted">{j.excluded ? 'This role is excluded, so it was not given a fit score.' : 'Not scored yet. Scores are computed when the company is refreshed.'}</p>}
            </div>

            <div>
              <H>Sources ({sightings.length || 1})</H>
              {sightings.length ? (
                <ul className="space-y-1 text-xs">
                  {sightings.map((s, i) => (
                    <li key={`${s.source_key}${i}`} className="flex items-center gap-2"><Badge>{sourceLabel(s.source_key)}</Badge>
                      {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-accent hover:underline"><span className="truncate">{hostOf(s.url)}</span><ExternalLink className="size-3 shrink-0" aria-hidden /></a> : <span className="text-muted">no link</span>}
                      <span className="ml-auto shrink-0 text-muted">last seen {relTime(s.seen_at)}</span></li>
                  ))}
                </ul>
              ) : <p className="text-xs text-muted">Listed on {sourceLabel(j.source_key)} only.</p>}
              {sightings.length > 1 && <p className="mt-1 text-[11px] text-faint">The same role appeared on multiple boards; they are merged into this one entry and every link is kept.</p>}
            </div>

            <div>
              <H>Job description</H>
              {j.description ? (
                <details className="group rounded-md border border-line">
                  <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted hover:text-fg">Show full description ({j.description.length.toLocaleString()} characters)</summary>
                  <div className="max-h-[28rem] overflow-y-auto whitespace-pre-wrap break-words border-t border-line px-3 py-2 text-[13px] leading-relaxed">{j.description}</div>
                </details>
              ) : <EmptyState title="No description was published" body="The board only provided a title. Open the original posting for details." />}
            </div>
          </div>
        )}
      </Drawer>
      <OpportunityDrawer id={oppId} onClose={() => setOppId(null)} onChanged={() => { void q.reload(); }} />
    </>
  );
}
