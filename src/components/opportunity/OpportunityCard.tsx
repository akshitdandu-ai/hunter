'use client';
import clsx from 'clsx';
import { Bookmark, BookmarkCheck, CheckCheck, ExternalLink, EyeOff, MapPin, Star } from 'lucide-react';
import Link from 'next/link';
import { Badge, Button } from '@/components/ui/primitives';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { EVIDENCE_LABEL, STAGE_LABEL, hostOf, relTime, signalLabel } from '@/lib/client/format';
import type { Opportunity } from '@/lib/client/types';

const EVIDENCE_TONE: Record<string, 'good' | 'accent' | 'info' | 'warn'> = { confirmed_open_role: 'good', explicit_hiring_intent: 'accent', strong_inferred: 'info', speculative: 'warn' };

export interface OpportunityCardProps { opp: Opportunity; onOpen?: (o: Opportunity) => void; onStatus?: (o: Opportunity, status: string) => void; compact?: boolean }

/** Formal jobs and proactive opportunities share one card, but are visibly different and never blurred together. */
export function OpportunityCard({ opp, onOpen, onStatus, compact }: OpportunityCardProps) {
  const proactive = opp.kind === 'proactive';
  const sig = opp.top_signal;
  const source = proactive ? sig?.source_url : opp.job_url;
  return (
    <article className={clsx('group rounded-lg border bg-surface p-3.5 transition-colors hover:border-line-strong', proactive ? 'border-dashed border-line-strong' : 'border-line')} data-testid="opportunity-card" data-kind={opp.kind}>
      <div className="flex items-start gap-3">
        <ScoreBadge score={opp.score} band={opp.band} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/companies/${opp.company_id}`} className="text-[13px] font-semibold hover:underline">{opp.company_name}</Link>
            {proactive
              ? <><Badge tone="info">Proactive — no listing</Badge><Badge tone={EVIDENCE_TONE[opp.evidence_level] ?? 'neutral'} title="How strong the evidence is. We never claim a company is hiring without evidence.">{EVIDENCE_LABEL[opp.evidence_level] ?? opp.evidence_level}</Badge></>
              : <Badge tone="good" title="A real, open listing on a company board or career page">Open role · confirmed</Badge>}
            {opp.status !== 'new' && <Badge tone="accent">{opp.status}</Badge>}
          </div>
          <button onClick={() => onOpen?.(opp)} className="mt-0.5 block max-w-full truncate text-left text-sm font-medium hover:text-accent">{opp.job_title ?? opp.title}</button>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
            {(opp.location_raw || opp.hq_city) && <span className="inline-flex items-center gap-1"><MapPin className="size-3" />{opp.location_raw ?? opp.hq_city}</span>}
            <span>{STAGE_LABEL[opp.company_stage] ?? opp.company_stage}</span>
            {opp.industries?.slice(0, 2).map((i) => <span key={i}>{i}</span>)}
            <span title={opp.last_signal_at ?? ''}>{relTime(opp.posted_at ?? opp.last_signal_at)}</span>
          </div>
        </div>
      </div>
      {!compact && (
        <>
          {opp.why_interesting && <p className="mt-2.5 text-[13px] leading-relaxed text-fg/90"><span className="font-medium">Why it matters: </span>{opp.why_interesting}</p>}
          {sig && <p className="mt-1.5 text-xs text-muted"><span className="font-medium text-fg/80">Signal:</span> {signalLabel(sig.signal_type)} — {sig.summary}</p>}
          {opp.suggested_action && <p className="mt-1.5 text-xs"><span className="font-medium">Suggested action:</span> <span className="text-muted">{opp.suggested_action}</span></p>}
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" onClick={() => onOpen?.(opp)}>Review</Button>
        {onStatus && (
          <>
            <Button size="sm" onClick={() => onStatus(opp, opp.status === 'saved' ? 'new' : 'saved')} aria-pressed={opp.status === 'saved'}>{opp.status === 'saved' ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}{opp.status === 'saved' ? 'Saved' : 'Save'}</Button>
            <Button size="sm" onClick={() => onStatus(opp, 'shortlisted')}><Star className="size-3" />Shortlist</Button>
            <Button size="sm" onClick={() => onStatus(opp, 'contacted')}><CheckCheck className="size-3" />Contacted</Button>
            <Button size="sm" variant="ghost" onClick={() => onStatus(opp, 'dismissed')}><EyeOff className="size-3" />Dismiss</Button>
          </>
        )}
        {source && <a href={source} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted hover:text-accent">{hostOf(source)}<ExternalLink className="size-3" /></a>}
      </div>
    </article>
  );
}
