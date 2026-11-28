'use client';
import { AlertTriangle, CheckCircle2, CircleSlash, Lock, Play, Plug, Plus, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Input, Select, Switch, type Tone } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { toast, useAction } from '@/lib/client/hooks';
import { fmtDateTime, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

/** Every status has a distinct colour AND an icon AND a text label. */
export const SOURCE_STATUS: Record<string, { label: string; tone: Tone; icon: React.ReactNode }> = {
  active: { label: 'Active', tone: 'good', icon: <CheckCircle2 className="size-3" aria-hidden /> },
  connected: { label: 'Connected', tone: 'info', icon: <Plug className="size-3" aria-hidden /> },
  not_connected: { label: 'Configured but not connected', tone: 'warn', icon: <CircleSlash className="size-3" aria-hidden /> },
  unavailable: { label: 'Unavailable', tone: 'bad', icon: <AlertTriangle className="size-3" aria-hidden /> },
  failed: { label: 'Failed', tone: 'bad', icon: <XCircle className="size-3" aria-hidden /> },
  restricted: { label: 'Restricted', tone: 'neutral', icon: <Lock className="size-3" aria-hidden /> },
};
export function SourceStatusBadge({ status, label }: { status: string; label?: string }) {
  const m = SOURCE_STATUS[status] ?? { label: humanize(status), tone: 'neutral' as Tone, icon: null };
  return <Badge tone={m.tone}>{m.icon}{label ?? m.label}</Badge>;
}

const FEED_KEYS = new Set(['news_rss', 'funding_rss']);
interface Feed { url: string; label?: string; type?: string }

export function SourceStatusCard({ source: s, onChanged }: { source: Row; onChanged: () => void | Promise<void> }) {
  const restricted = s.status === 'restricted' || !!s.restriction;
  const manual = s.kind === 'manual';
  const runnable = !restricted && !manual;
  const toggle = useAction(); const interval = useAction(); const run = useAction(); const feedsAct = useAction();
  const [mins, setMins] = useState(String(s.intervalMinutes));
  const [result, setResult] = useState<Row | null>(null);
  const initialFeeds: Feed[] = Array.isArray(s.config?.feeds) ? (s.config.feeds as Feed[]) : [];
  const [feeds, setFeeds] = useState<Feed[]>(initialFeeds);
  const feedsDirty = JSON.stringify(feeds) !== JSON.stringify(initialFeeds);
  const minsNum = Number(mins);
  const minsValid = Number.isInteger(minsNum) && minsNum >= 15;

  const patch = (body: Row) => api(`/sources/${s.key}`, { method: 'PATCH', body });
  const setEnabled = (v: boolean) => toggle.run(async () => { await patch({ enabled: v }); toast(`${s.name} ${v ? 'enabled' : 'disabled'}`, 'success'); await onChanged(); });
  const saveInterval = () => interval.run(async () => { await patch({ intervalMinutes: minsNum }); toast('Interval saved', 'success'); await onChanged(); });
  const runNow = () => run.run(async () => { setResult(null); const r = await api<Row>(`/sources/${s.key}/run`, { method: 'POST', body: {} }); setResult(r); await onChanged(); });
  const saveFeeds = () => feedsAct.run(async () => {
    const bad = feeds.find((f) => !/^https?:\/\/\S+$/i.test(f.url.trim()));
    if (bad) throw new Error(`“${bad.url || 'empty URL'}” is not a valid http(s) feed URL.`);
    const clean = feeds.map((f) => ({ url: f.url.trim(), ...(f.label?.trim() ? { label: f.label.trim() } : {}), type: f.type ?? 'news' }));
    await patch({ config: { ...s.config, feeds: clean } });
    setFeeds(clean);
    toast('Feeds saved', 'success'); await onChanged();
  });
  const setFeed = (i: number, p: Partial<Feed>) => setFeeds((x) => x.map((f, j) => (j === i ? { ...f, ...p } : f)));

  const lr = s.lastRun;
  return (
    <article className="rounded-lg border border-line bg-surface p-4" aria-label={s.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h4 className="text-[13px] font-semibold">{s.name}</h4><SourceStatusBadge status={s.status} label={s.statusLabel} />{manual && <Badge>Manual capture</Badge>}</div>
          <p className="mt-1 text-xs text-muted"><span className="font-medium text-fg">Why: </span>{s.reason}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span id={`en-${s.key}`}>{restricted ? 'Cannot be enabled' : s.enabled ? 'Enabled' : 'Disabled'}</span>
          <Switch checked={s.enabled && !restricted} disabled={restricted || toggle.pending} onChange={setEnabled} label={`Enable ${s.name}`} />
        </div>
      </div>

      <p className="mt-2 text-xs">{s.description}</p>
      {s.notes && <p className="mt-1 text-xs text-muted">{s.notes}</p>}

      {restricted && s.restriction && (
        <div className="mt-3 space-y-1 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
          <p><span className="font-medium">Why it is restricted: </span><span className="text-muted">{s.restriction.reason}</span></p>
          {s.restriction.alternative && <p><span className="font-medium">Compliant alternative: </span><span className="text-muted">{s.restriction.alternative}</span></p>}
          <p className="text-faint">This source is never collected and cannot be switched on.</p>
        </div>
      )}

      {s.requiredEnv?.length > 0 && (
        <div className="mt-3 rounded-md border border-line px-3 py-2 text-xs">
          <div className="mb-1 font-medium">Credentials (server environment)</div>
          <ul className="flex flex-wrap gap-1.5">{s.requiredEnv.map((e: string) => { const missing = s.missingEnv?.includes(e); return <li key={e}><Badge tone={missing ? 'warn' : 'good'}><code className="font-mono">{e}</code>{missing ? ' · missing' : ' · set'}</Badge></li>; })}</ul>
          {s.missingEnv?.length > 0 && <p className="mt-1.5 text-muted">Set the missing variable(s) in the server environment and restart. Keys are never entered in this page.</p>}
        </div>
      )}

      {!restricted && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
          <Fact k="Last run" v={s.lastRunAt ? <span title={fmtDateTime(s.lastRunAt)}>{relTime(s.lastRunAt)}</span> : 'Never'} />
          <Fact k="Last success" v={s.lastSuccessAt ? <span title={fmtDateTime(s.lastSuccessAt)}>{relTime(s.lastSuccessAt)}</span> : 'Never'} />
          <Fact k="Targets" v={s.targets === null ? 'n/a' : s.targets} />
          <Fact k="Consecutive failures" v={<span className={s.consecutiveFailures > 0 ? 'font-medium text-bad' : ''}>{s.consecutiveFailures}</span>} />
          {lr && <div className="col-span-2 sm:col-span-4"><dt className="text-faint">Last run result</dt><dd className="tabular">{humanize(lr.status)}: {lr.fetched} fetched, {lr.inserted} new, {lr.duplicates} duplicates, {lr.errors} errors <span className="text-faint">· {relTime(lr.startedAt)}</span></dd></div>}
        </dl>
      )}
      {s.lastError && !restricted && <p className="mt-2 break-words rounded-md bg-bad-soft px-2.5 py-1.5 text-xs text-bad"><span className="font-medium">Last error: </span>{s.lastError}</p>}

      {FEED_KEYS.has(s.key) && (
        <fieldset className="mt-3 space-y-2 rounded-md border border-line p-3">
          <legend className="px-1 text-xs font-medium">Feeds</legend>
          {feeds.length === 0 && <p className="text-xs text-warn">No feeds configured, so this source has nothing to read.</p>}
          {feeds.map((f, i) => (
            <div key={i} className="grid gap-1.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_7rem_auto]">
              <Input value={f.url} onChange={(e) => setFeed(i, { url: e.target.value })} placeholder="https://example.com/feed.xml" aria-label={`Feed ${i + 1} URL`} />
              <Input value={f.label ?? ''} onChange={(e) => setFeed(i, { label: e.target.value })} placeholder="Label" aria-label={`Feed ${i + 1} label`} />
              <Select value={f.type ?? 'news'} onChange={(e) => setFeed(i, { type: e.target.value })} aria-label={`Feed ${i + 1} type`}><option value="news">News</option><option value="funding">Funding</option><option value="blog">Blog</option></Select>
              <Button size="sm" variant="ghost" aria-label={`Remove feed ${i + 1}`} onClick={() => setFeeds((x) => x.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setFeeds((x) => [...x, { url: '', label: '', type: s.key === 'funding_rss' ? 'funding' : 'news' }])}><Plus className="size-3" />Add feed</Button>
            <Button size="sm" variant="primary" loading={feedsAct.pending} disabled={!feedsDirty} onClick={saveFeeds}>Save feeds</Button>
            {feedsDirty && <span className="text-xs text-warn">Unsaved changes</span>}
          </div>
          {feedsAct.error && <p role="alert" className="text-xs text-bad">{feedsAct.error}</p>}
        </fieldset>
      )}

      {runnable && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3">
          <label className="space-y-1"><span className="text-xs font-medium text-muted">Check every (minutes, min 15)</span>
            <span className="flex items-center gap-1.5"><Input type="number" min={15} step={1} value={mins} onChange={(e) => setMins(e.target.value)} className="w-24 tabular" aria-invalid={!minsValid} />
              <Button size="sm" loading={interval.pending} disabled={!minsValid || minsNum === s.intervalMinutes} onClick={saveInterval}>Save</Button></span></label>
          <div className="ml-auto"><Button size="sm" loading={run.pending} onClick={runNow} title="Runs this source once now, ignoring its interval"><Play className="size-3" />Run now</Button></div>
        </div>
      )}
      {!minsValid && runnable && <p className="mt-1 text-[11px] text-bad">Interval must be a whole number of at least 15 minutes.</p>}

      {result && (
        <div role="status" className="mt-3 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
          {result.queued ? (
            <p><span className="font-medium">Queued, not run yet.</span> {result.note} A worker will pick it up; nothing has been fetched so far.{result.jobId ? <span className="text-faint"> Job #{result.jobId}.</span> : null}</p>
          ) : (
            <div className="space-y-0.5">
              <p><span className="font-medium">Ran inline (no worker): {humanize(result.status)}.</span> {result.message}</p>
              {result.status === 'skipped'
                ? <p className="text-muted">Nothing was collected. The reason above is why the run was skipped.</p>
                : <p className="tabular text-muted">{result.fetched} fetched · {result.inserted} new · {result.duplicates} duplicates · {result.errors} errors{result.targets !== undefined ? ` · ${result.targets} target(s)` : ''}</p>}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) { return <div><dt className="text-faint">{k}</dt><dd className="tabular">{v}</dd></div>; }
