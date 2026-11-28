'use client';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Badge, Card, Section, type Tone } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { SourceStatusBadge, SourceStatusCard } from './SourceStatusCard';
import { useApi } from '@/lib/client/hooks';
import { fmtDateTime, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

const GROUPS: { id: string; label: string; hint: string }[] = [
  { id: 'jobs', label: 'Job boards and ATS', hint: 'Open roles from company careers pages and applicant-tracking systems.' },
  { id: 'news', label: 'News and funding', hint: 'RSS and news feeds for hiring, funding and expansion news.' },
  { id: 'company_site', label: 'Company websites', hint: 'Public pages and feeds on the companies you track.' },
  { id: 'linkedin', label: 'LinkedIn', hint: 'Restricted for compliance reasons; use the manual alternatives.' },
  { id: 'discovery', label: 'Discovery', hint: 'Sources that propose new companies for your review.' },
];
const ORDER = ['active', 'connected', 'not_connected', 'unavailable', 'failed', 'restricted'];
const RUN_TONE: Record<string, Tone> = { success: 'good', partial: 'warn', failed: 'bad', skipped: 'neutral', running: 'info' };

export function SourcesSettings() {
  const src = useApi<Row[]>('/sources');
  const runs = useApi<Row[]>('/runs?limit=30');
  const reloadAll = async () => { await Promise.all([src.reload(), runs.reload()]); };

  if (src.loading && !src.data) return <LoadingState rows={5} />;
  if (src.error && !src.data) return <ErrorState error={src.error} onRetry={src.reload} />;
  const sources = src.data ?? [];
  const counts = ORDER.map((s) => ({ s, n: sources.filter((x) => x.status === s).length })).filter((c) => c.n > 0);
  const nameOf = (key: string) => sources.find((x) => x.key === key)?.name ?? key;

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-3 text-xs text-muted">
        <p>Each source shows its <strong className="text-fg">real status and the reason for it</strong>. A source is only “Active” if it has actually run; one that lacks credentials or targets is shown as not connected, and restricted sources are never collected. API keys are set in the server environment, never in this page.</p>
        {counts.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{counts.map((c) => <span key={c.s} className="inline-flex items-center gap-1"><SourceStatusBadge status={c.s} /><span className="tabular">{c.n}</span></span>)}</div>}
      </div>
      {src.error && <ErrorState error={src.error} onRetry={src.reload} />}
      {sources.length === 0 && <EmptyState title="No sources reported" body="The server returned no connectors." />}

      {GROUPS.map((g) => {
        const items = sources.filter((x) => x.group === g.id);
        if (!items.length) return null;
        return (
          <Section key={g.id} title={g.label} hint={g.hint}>
            <div className="grid gap-3 xl:grid-cols-2">{items.map((s) => <SourceStatusCard key={s.key} source={s} onChanged={reloadAll} />)}</div>
          </Section>
        );
      })}

      <Section title="Recent runs" hint="The latest collection runs across all sources. Expand a row for its log.">
        {runs.loading && !runs.data && <LoadingState rows={3} />}
        {runs.error && !runs.data && <ErrorState error={runs.error} onRetry={runs.reload} />}
        {runs.data && runs.data.length === 0 && <EmptyState title="No runs yet" body="Nothing has been collected yet. Use “Run now” on a source, or start the worker (see Automation)." />}
        {runs.data && runs.data.length > 0 && (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <tr><th className="w-8 px-2 py-2"><span className="sr-only">Expand</span></th><th className="px-2 py-2">Source</th><th className="px-2 py-2">Status</th><th className="px-2 py-2 text-right">Fetched</th><th className="px-2 py-2 text-right">New</th><th className="px-2 py-2 text-right">Duplicates</th><th className="px-2 py-2 text-right">Errors</th><th className="px-2 py-2">Started</th></tr>
              </thead>
              <tbody>{runs.data.map((r) => <RunRow key={r.id} run={r} name={nameOf(r.source_key)} />)}</tbody>
            </table>
          </Card>
        )}
      </Section>
    </div>
  );
}

function RunRow({ run: r, name }: { run: Row; name: string }) {
  const [open, setOpen] = useState(false);
  const logs = useApi<Row[]>(open ? `/runs/${r.id}/logs` : null);
  return (
    <>
      <tr className="border-b border-line last:border-0">
        <td className="px-2 py-1.5"><button type="button" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} log for ${name} run`} onClick={() => setOpen(!open)} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg">{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button></td>
        <td className="px-2 py-1.5 font-medium">{name}<span className="ml-1.5 text-faint">{humanize(r.trigger)}</span></td>
        <td className="px-2 py-1.5"><Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{humanize(r.status)}</Badge>{r.problem_logs > 0 && <span className="ml-1.5 text-warn" title="Warnings or errors in the log">{r.problem_logs} issue(s)</span>}</td>
        <td className="px-2 py-1.5 text-right tabular">{r.fetched}</td><td className="px-2 py-1.5 text-right tabular">{r.inserted}</td><td className="px-2 py-1.5 text-right tabular">{r.duplicates}</td>
        <td className={`px-2 py-1.5 text-right tabular ${r.errors > 0 ? 'font-medium text-bad' : ''}`}>{r.errors}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-muted" title={fmtDateTime(r.started_at)}>{relTime(r.started_at)}</td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-surface-2/50"><td />
          <td colSpan={7} className="px-2 py-2">
            {r.error_message && <p className="mb-1.5 break-words text-bad">{r.error_message}</p>}
            {logs.loading && !logs.data && <p className="text-muted" role="status">Loading log…</p>}
            {logs.error && <p className="text-bad">{logs.error}</p>}
            {logs.data && (logs.data.length === 0 ? <p className="text-muted">No log lines for this run.</p> : (
              <ul className="max-h-64 space-y-0.5 overflow-y-auto font-mono text-[11px]">{logs.data.map((l, i) => (
                <li key={i} className={`break-words ${l.level === 'error' ? 'text-bad' : l.level === 'warn' ? 'text-warn' : 'text-muted'}`}><span className="text-faint">{fmtDateTime(l.at)}</span> <span className="font-semibold uppercase">{l.level}</span> {l.message}{l.data && Object.keys(l.data).length > 0 ? <span className="text-faint"> {JSON.stringify(l.data)}</span> : null}</li>))}</ul>))}
          </td></tr>
      )}
    </>
  );
}
