'use client';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/primitives';
import { EVIDENCE_LABEL, hostOf, pct, relTime, signalLabel } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

/** One detected signal with its evidence quote, confidence and link to the original source. */
export function SignalCard({ signal, showCompany = false, dense = false }: { signal: Row; showCompany?: boolean; dense?: boolean }) {
  const neg = signal.polarity === 'negative';
  const url = signal.source_url ?? signal.sourceUrl;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={neg ? 'bad' : signal.signal_group === 'hiring' || signal.signal_group === 'founder' ? 'accent' : signal.signal_group === 'funding' ? 'good' : 'info'}>{signalLabel(signal.signal_type ?? signal.type)}</Badge>
        {signal.evidence_level && !neg && <Badge>{EVIDENCE_LABEL[signal.evidence_level] ?? signal.evidence_level}</Badge>}
        {showCompany && signal.company_name && <Link href={`/companies/${signal.company_id}`} className="text-xs font-medium hover:underline">{signal.company_name}</Link>}
        <span className="ml-auto text-[11px] text-muted tabular" title={signal.occurred_at}>{relTime(signal.occurred_at)}</span>
      </div>
      <p className="mt-1 text-[13px]">{signal.summary}</p>
      {!dense && signal.evidence_quote && <blockquote className="mt-1 border-l-2 border-line-strong pl-2 text-xs italic text-muted">“{signal.evidence_quote}”</blockquote>}
      <div className="mt-1 flex items-center gap-3 text-[11px] text-muted">
        <span>confidence {pct(signal.confidence)}</span>
        {signal.origin && <span>{signal.origin === 'ai' ? 'AI-read' : signal.origin === 'job' ? 'from job listing' : 'rule-based'}</span>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-accent hover:underline">{hostOf(url) || 'source'}<ExternalLink className="size-3" /></a>}
      </div>
    </div>
  );
}
