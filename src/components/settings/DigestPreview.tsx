'use client';
import { Mail, RefreshCw } from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { useApi } from '@/lib/client/hooks';
import { fmtDateTime, humanize } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

const SECTION_LABEL: Record<string, string> = { newJobs: 'New jobs', hiringSignals: 'Hiring signals', proactive: 'Proactive opportunities', fundingGrowth: 'Funding and growth' };

/** What the digest would contain right now, using the SAVED notification settings. The email HTML is shown in a fully sandboxed iframe. */
export function DigestPreview({ refreshKey }: { refreshKey?: number }) {
  const q = useApi<Row>(`/digest/preview?k=${refreshKey ?? 0}`);
  const d = q.data;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Built from your saved settings, covering the last 24 hours. Save any changes above to see them reflected here.</p>
        <Button size="sm" onClick={() => void q.reload()} loading={q.loading && !!d}><RefreshCw className="size-3" />Refresh preview</Button>
      </div>
      {q.loading && !d && <LoadingState rows={3} />}
      {q.error && !d && <ErrorState error={q.error} onRetry={q.reload} />}
      {d && (d.content.empty ? (
        <EmptyState title="Nothing cleared your bar in the last 24h" icon={<Mail className="size-6" />}
          body={<>No opportunity or signal scored at least {d.content.minScore} in the last 24 hours. That is a real result: the digest never pads with filler. With “skip if empty” on, no email is sent on a day like this.</>} />
      ) : (
        <>
          <Card className="space-y-2 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium">{d.rendered.subject}</span><Badge tone="accent">{d.content.count} {d.content.count === 1 ? 'company' : 'companies'}</Badge><span className="text-muted">min score {d.content.minScore} · generated {fmtDateTime(d.content.generatedAt)}</span></div>
            {d.content.actions.length > 0 && (
              <div><h4 className="mb-1 font-medium text-muted">Recommended actions</h4>
                <ul className="space-y-1">{d.content.actions.map((a: Row, i: number) => (
                  <li key={i} className="flex flex-wrap items-center gap-2"><ScoreBadge score={a.score} band={a.band} size="sm" /><span className="font-medium">{a.company}</span><span className="text-muted">{a.title}</span><Badge>{humanize(a.kind)}</Badge></li>))}</ul></div>
            )}
            <p className="text-muted">{Object.entries(SECTION_LABEL).map(([k, l]) => `${l}: ${d.content.sections[k]?.length ?? 0}`).join(' · ')}</p>
          </Card>
          <iframe title="Digest email preview" sandbox="" srcDoc={d.rendered.html} className="h-[28rem] w-full rounded-lg border border-line bg-white" />
        </>
      ))}
    </div>
  );
}
