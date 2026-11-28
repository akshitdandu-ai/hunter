'use client';
import { Compass, Newspaper, Rocket, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Section } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { DiscoveryCard, type Decision } from '@/components/company/DiscoveryCard';
import { errText } from '@/components/company/CompanyCard';
import { api } from '@/lib/client/api';
import { toast, useApi } from '@/lib/client/hooks';
import type { Row } from '@/lib/client/types';

type Source = 'funding_rss' | 'yc_directory' | 'ai';
const SOURCES: { key: Source; label: string; icon: React.ReactNode; hint: string }[] = [
  { key: 'funding_rss', label: 'Funding news', icon: <Newspaper className="size-3.5" />, hint: 'Reads public funding-news feeds' },
  { key: 'yc_directory', label: 'YC directory', icon: <Rocket className="size-3.5" />, hint: 'Reads a community mirror of the YC directory' },
  { key: 'ai', label: 'AI-assisted', icon: <Sparkles className="size-3.5" />, hint: 'Needs an AI provider; results are unverified' },
];
const VERDICT: Record<Decision, string> = { approve: 'now tracked', priority: 'added as priority', watchlist: 'added to watchlist', reject: 'rejected — it will not be suggested again' };

interface RunResult { source: Source; tone: 'good' | 'warn' | 'bad' | 'neutral'; text: string }

function describe(source: Source, out: Row): RunResult {
  const v = out[source];
  if (source === 'ai') {
    if (v?.skipped) return { source, tone: 'warn', text: String(v.skipped) };
    return { source, tone: v?.added ? 'good' : 'neutral', text: `AI suggested ${v?.added ?? 0} new compan${v?.added === 1 ? 'y' : 'ies'} (${v?.existing ?? 0} already known). They are in the queue below, marked unverified.` };
  }
  const text = typeof v === 'string' && v ? v : 'The source returned no message.';
  const bad = /not connected|restricted|disabled|failed|error|cannot|could not|unavailable|blocked/i.test(text);
  return { source, tone: bad ? 'warn' : 'neutral', text };
}

export default function DiscoverPage() {
  const q = useApi<{ queue: Row[] }>('/discover');
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState<Source | null>(null);
  const [results, setResults] = useState<RunResult[]>([]);

  const queue = q.data?.queue;

  const decide = async (c: Row, decision: Decision) => {
    setPending((s) => new Set(s).add(c.id));
    try {
      await api(`/discover/${c.id}/decision`, { method: 'POST', body: { decision } });
      q.setData({ queue: (q.data?.queue ?? []).filter((x) => x.id !== c.id) });
      toast(`${c.name}: ${VERDICT[decision]}`, 'success');
    } catch (e) {
      toast(errText(e), 'error');
      if (/not awaiting review/i.test(errText(e))) await q.reload(); // already decided elsewhere
    } finally { setPending((s) => { const n = new Set(s); n.delete(c.id); return n; }); }
  };

  const run = async (source: Source) => {
    setRunning(source);
    try {
      const out = await api<Row>('/discover/run', { method: 'POST', body: { source } });
      const r = describe(source, out);
      setResults((x) => [r, ...x.filter((y) => y.source !== source)]);
      await q.reload();
    } catch (e) { setResults((x) => [{ source, tone: 'bad' as const, text: errText(e) }, ...x.filter((y) => y.source !== source)]); }
    finally { setRunning(null); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Discover</h1>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">Companies found by discovery wait here for your review. <strong className="font-medium text-fg">Nothing becomes tracked without your approval</strong>, and a company you reject is never suggested again. Funding rounds and facts are shown as verified only when a cited source states them.</p>
      </div>

      <Section title="Run discovery now" hint="Each run adds candidates to the queue below. Nothing is tracked automatically.">
        <Card className="space-y-3 p-3">
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((s) => <Button key={s.key} loading={running === s.key} disabled={running !== null && running !== s.key} title={s.hint} onClick={() => run(s.key)}>{s.icon}{s.label}</Button>)}
          </div>
          {running && <p role="status" className="text-xs text-muted">Running {SOURCES.find((s) => s.key === running)?.label}… this can take up to a minute while sources are fetched and analysed.</p>}
          {results.length > 0 && (
            <ul className="space-y-1.5" aria-live="polite">
              {results.map((r) => (
                <li key={r.source} className="flex items-start gap-2 text-xs"><Badge tone={r.tone} className="shrink-0">{SOURCES.find((s) => s.key === r.source)?.label}</Badge><span className="min-w-0 break-words text-muted">{r.text}</span></li>
              ))}
            </ul>
          )}
        </Card>
      </Section>

      <Section title={queue ? `Review queue · ${queue.length}` : 'Review queue'} hint="Sorted by initial fit score. Approve to start tracking, or reject to remove it for good.">
        {q.loading && !queue ? <LoadingState rows={3} />
          : q.error && !queue ? <ErrorState error={q.error} onRetry={q.reload} />
          : !queue || queue.length === 0 ? (
            <EmptyState title="The review queue is empty" icon={<Compass className="size-6" />}
              body="Nothing is waiting for your decision. Run a discovery source above, or let the scheduled collection find companies. If a source returns nothing, it says so above rather than inventing candidates." />
          ) : (
            <div className="space-y-3">{queue.map((c) => <DiscoveryCard key={c.id} company={c} busy={pending.has(c.id)} onDecide={(d) => decide(c, d)} />)}</div>
          )}
        {q.error && queue && <ErrorState error={q.error} onRetry={q.reload} />}
      </Section>
    </div>
  );
}
