'use client';
import clsx from 'clsx';
import { Bookmark, BookmarkCheck, CheckCheck, ChevronDown, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button } from '@/components/ui/primitives';
import { fmtDate, hostOf, humanize, pct, relTime, signalLabel } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

const NEGATIVE = new Set(['layoffs', 'shutdown', 'restructuring', 'financial_difficulty', 'leadership_departure', 'hiring_freeze', 'product_discontinued', 'funding_setback']);

export interface ActivityCardProps { activity: Row; onFlag: (a: Row, flags: { reviewed?: boolean; saved?: boolean }) => void; busy?: boolean }

/** One deduplicated activity. Other places the same story was seen are listed under "also reported by". */
export function ActivityCard({ activity: a, onFlag, busy }: ActivityCardProps) {
  const [showSightings, setShowSightings] = useState(false);
  const others: Row[] = ((a.sightings ?? []) as Row[]).filter((s) => !(s.url === a.url && s.source_key === a.source_key));
  const aiSource: string | undefined = a.entities?.analysis_source;
  const summaryLabel = aiSource === 'ai' ? 'AI summary' : aiSource ? 'Rule-based summary' : null;
  const published = a.published_at ? fmtDate(a.published_at) : null;
  const sigTone = a.signal_type ? (NEGATIVE.has(a.signal_type) ? 'bad' : 'accent') : 'neutral';

  return (
    <article className={clsx('rounded-lg border bg-surface p-3.5 transition-colors hover:border-line-strong', a.is_new ? 'border-accent/40' : 'border-line')} data-testid="activity-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {a.is_new && <Badge tone="accent">NEW</Badge>}
        {a.company_id ? <Link href={`/companies/${a.company_id}`} className="text-[13px] font-semibold hover:underline">{a.company_name}</Link> : <span className="text-xs text-muted">No matched company</span>}
        <Badge title="Type of source">{humanize(a.source_type)}</Badge>
        <Badge title="Source">{humanize(a.source_key)}</Badge>
        {a.category && <Badge tone="info">{humanize(a.category)}</Badge>}
        {a.analysis_status === 'pending' && <Badge tone="warn" title="Not analysed yet; category and signals will appear after the next analysis run.">Analysis pending</Badge>}
        {a.relevance_score !== null && a.relevance_score !== undefined && <span className="ml-auto text-[11px] text-muted tabular" title="How relevant this is to your search, 0–100">Relevance <span className="font-semibold text-fg">{a.relevance_score}</span></span>}
      </div>

      <h3 className="mt-1.5 text-sm font-medium leading-snug">
        {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:text-accent hover:underline">{a.title || a.url}</a> : (a.title || 'Untitled')}
      </h3>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
        {a.author && <span>by {a.author}</span>}
        <span title={a.published_at ?? undefined}>{published ? `Published ${published}` : 'Publish date unknown'}</span>
        <span title={a.collected_at}>Collected {relTime(a.collected_at)}</span>
      </div>

      {(a.ai_summary || a.content) && (
        <p className="mt-2 text-[13px] leading-relaxed text-fg/90">
          <span className="font-medium text-muted">{a.ai_summary ? (summaryLabel ?? 'Summary') : 'Excerpt'}: </span>
          {a.ai_summary ?? `${String(a.content).slice(0, 280)}${String(a.content).length > 280 ? '…' : ''}`}
        </p>
      )}

      {a.signal_type && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          <Badge tone={sigTone}>{signalLabel(a.signal_type)}</Badge>
          <span className="text-muted tabular">strength {a.signal_strength ?? '—'}/100 · confidence {pct(a.confidence)}</span>
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowSightings((v) => !v)} aria-expanded={showSightings} className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
            <ChevronDown className={clsx('size-3 transition-transform', showSightings && 'rotate-180')} aria-hidden />
            also reported by {others.length} other source{others.length === 1 ? '' : 's'}
          </button>
          {showSightings && (
            <ul className="mt-1.5 space-y-1 rounded-md bg-surface-2 px-2.5 py-2 text-xs">
              {others.map((s, i) => (
                <li key={`${s.url}${i}`} className="flex items-center gap-2"><Badge>{humanize(s.source_key)}</Badge>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-accent hover:underline"><span className="truncate">{s.title || hostOf(s.url)}</span><ExternalLink className="size-3 shrink-0" aria-hidden /></a></li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant={a.reviewed ? 'primary' : 'secondary'} aria-pressed={!!a.reviewed} disabled={busy} onClick={() => onFlag(a, { reviewed: !a.reviewed })}><CheckCheck className="size-3" />{a.reviewed ? 'Reviewed' : 'Mark reviewed'}</Button>
        <Button size="sm" variant={a.saved ? 'primary' : 'secondary'} aria-pressed={!!a.saved} disabled={busy} onClick={() => onFlag(a, { saved: !a.saved })}>{a.saved ? <BookmarkCheck className="size-3" /> : <Bookmark className="size-3" />}{a.saved ? 'Saved' : 'Save'}</Button>
        {a.url && <a href={a.url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted hover:text-accent" aria-label={`Original source on ${hostOf(a.url)} (opens in a new tab)`}>{hostOf(a.url)}<ExternalLink className="size-3" /></a>}
      </div>
    </article>
  );
}
