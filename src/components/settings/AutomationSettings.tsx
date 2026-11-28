'use client';
import { AlertTriangle, CheckCircle2, Play, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Section, Stat, Switch, type Tone } from '@/components/ui/primitives';
import { ErrorState, LoadingState } from '@/components/common/states';
import { NumberInput, SaveBar, SettingsBlock, useSettingsSection } from './ChipListEditor';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import { fmtDateTime, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import type { SchedulesSettings } from '@/server/settings-schema';

const every = (m?: number | null) => (m == null ? null : m % 1440 === 0 ? `every ${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `every ${m / 60} h` : `every ${m} min`);
const STATUS_TONE: Record<string, Tone> = { enqueued: 'info', ok: 'good', success: 'good', error: 'bad', failed: 'bad', disabled: 'neutral' };

const INTERVALS: { key: keyof SchedulesSettings; label: string; min: number; what: string }[] = [
  { key: 'jobsMinutes', label: 'Job monitoring', min: 15, what: 'Careers pages and ATS boards' },
  { key: 'activityMinutes', label: 'Company activity', min: 15, what: 'Company websites and posts' },
  { key: 'newsMinutes', label: 'Funding and news', min: 60, what: 'RSS and news feeds' },
  { key: 'discoveryMinutes', label: 'Discovery', min: 60, what: 'Proposing new companies' },
  { key: 'recalcMinutes', label: 'Recalculation', min: 15, what: 'Re-scoring opportunities' },
  { key: 'maintenanceMinutes', label: 'Maintenance', min: 60, what: 'Clean-up and housekeeping' },
];

export function AutomationSettings({ settings, onSaved }: { settings: SchedulesSettings; onSaved: (v: SchedulesSettings) => void }) {
  const sch = useApi<Row>('/scheduler');
  const s = useSettingsSection<SchedulesSettings>('schedules', settings, async (v) => { onSaved(v); await sch.reload(); });
  const drain = useAction();
  const [drainResult, setDrainResult] = useState<Row | null>(null);

  if (sch.loading && !sch.data) return <LoadingState rows={4} />;
  if (sch.error && !sch.data) return <ErrorState error={sch.error} onRetry={sch.reload} />;
  const d = sch.data;
  if (!d) return null;
  const w = d.worker;
  const counts: Record<string, number> = d.queue?.counts ?? {};
  const dead: Row[] = d.queue?.dead ?? [];

  const toggle = async (key: string, enabled: boolean) => { try { await api(`/scheduler/${key}`, { method: 'PATCH', body: { enabled } }); await sch.reload(); } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); } };
  const runNow = async (key: string, label: string) => {
    try {
      const r = await api<{ enqueued: number }>(`/scheduler/${key}/run`, { method: 'POST', body: {} });
      toast(r.enqueued > 0 ? `${label}: ${r.enqueued} job(s) queued. They run when a worker (or “Process queue now”) picks them up.` : `${label}: nothing queued (sources disabled, ran recently, or already queued).`, r.enqueued > 0 ? 'success' : 'info');
      await sch.reload();
    } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); }
  };
  const processQueue = () => drain.run(async () => { const r = await api<Row>('/scheduler/drain', { method: 'POST', body: {} }); setDrainResult(r); await sch.reload(); });

  return (
    <div className="space-y-6">
      <Section title="Background worker">
        {w.alive ? (
          <Card className="flex items-start gap-3 border-good/30 bg-good-soft px-4 py-3 text-xs text-good">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div><div className="text-[13px] font-medium">Worker is running</div><p className="mt-0.5">Last check-in {relTime(w.lastSeen)}{w.host ? ` from ${w.host}` : ''}; {w.processed} job(s) processed. {w.note}</p></div>
          </Card>
        ) : (
          <Card className="flex items-start gap-3 border-warn/40 bg-warn-soft px-4 py-3 text-xs text-warn">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="space-y-1">
              <div className="text-[13px] font-medium">Scheduled collection is NOT active</div>
              <p>{w.note}</p>
              {w.lastSeen && <p>Last seen {relTime(w.lastSeen)}.</p>}
              <p>Until a worker runs, nothing is collected on a schedule. Start it with <code className="font-mono">npm run worker</code> on an always-on host, or call <code className="font-mono">/api/cron/tick</code> on a schedule with your <code className="font-mono">CRON_SECRET</code>. See <code className="font-mono">docs/DEPLOYMENT.md</code>. In the meantime you can run sources by hand or use “Process queue now” below.</p>
            </div>
          </Card>
        )}
      </Section>

      <Section title="Schedules" hint="What the worker runs and when. “Next run” is only filled in after the scheduler has ticked at least once.">
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <tr><th className="px-3 py-2">Schedule</th><th className="px-2 py-2">Enabled</th><th className="px-2 py-2">Interval</th><th className="px-2 py-2">Last run</th><th className="px-2 py-2">Next run</th><th className="px-2 py-2">Last status</th><th className="px-2 py-2"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {(d.schedules as Row[]).map((r) => (
                <tr key={r.key} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-2 font-medium">{r.label}</td>
                  <td className="px-2 py-2"><Switch checked={r.enabled} onChange={(v) => void toggle(r.key, v)} label={`Enable ${r.label}`} /></td>
                  <td className="px-2 py-2 text-muted">{every(r.intervalMinutes) ?? 'At the digest time (Notifications tab)'}</td>
                  <td className="px-2 py-2 text-muted" title={fmtDateTime(r.lastRunAt)}>{r.lastRunAt ? relTime(r.lastRunAt) : 'Never'}</td>
                  <td className="px-2 py-2 text-muted" title={fmtDateTime(r.nextRunAt)}>{!r.enabled ? 'Paused' : r.nextRunAt ? relTime(r.nextRunAt) : 'Not scheduled yet'}</td>
                  <td className="px-2 py-2">{r.lastStatus ? <Badge tone={STATUS_TONE[r.lastStatus] ?? 'neutral'}>{humanize(r.lastStatus)}</Badge> : <span className="text-faint">None</span>}{r.lastError && <p className="mt-1 max-w-xs break-words text-bad">{r.lastError}</p>}</td>
                  <td className="px-2 py-2 text-right"><Button size="sm" onClick={() => void runNow(r.key, r.label)}><Play className="size-3" />Run now</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </Section>

      <SettingsBlock title="Intervals" description="How often each group runs. Each source also has its own interval (Sources tab), which is a floor: a schedule never hits a source more often than that.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {INTERVALS.map((i) => <NumberInput key={i.key} label={`${i.label} (minutes)`} min={i.min} value={s.draft[i.key]} onChange={(n) => s.patch({ [i.key]: n } as Partial<SchedulesSettings>)} error={s.err(i.key)} hint={`${i.what}. Minimum ${i.min}.`} />)}
        </div>
        <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error} />
      </SettingsBlock>

      <Section title="Job queue" hint="Work waiting for a worker. Counts are for the last 7 days."
        action={<Button size="sm" onClick={() => void sch.reload()}><RefreshCw className="size-3" />Refresh</Button>}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {['queued', 'running', 'done', 'failed', 'dead'].map((k) => <Stat key={k} label={humanize(k)} value={counts[k] ?? 0} />)}
        </div>
        <Card className="space-y-2 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" loading={drain.pending} onClick={processQueue}><Play className="size-3.5" />Process queue now</Button>
            <p className="min-w-0 flex-1 text-muted">Runs the scheduler and processes due jobs inside this request for up to 25 seconds. Use it when no worker is running; it does nothing a worker would not do.</p>
          </div>
          {drainResult && (
            <div role="status" className="rounded-md bg-surface-2 px-3 py-2">
              <p className="font-medium">Processed {drainResult.processed?.length ?? 0} job(s){drainResult.processed?.length ? `, ${drainResult.processed.filter((p: Row) => !p.ok).length} failed` : ''}.</p>
              {Object.keys(drainResult.enqueued ?? {}).length > 0 && <p className="text-muted">Newly queued: {Object.entries(drainResult.enqueued as Record<string, number>).map(([k, n]) => `${k} ${n}`).join(', ')}.</p>}
              {(drainResult.processed?.length ?? 0) === 0 && <p className="text-muted">The queue was empty: nothing was due.</p>}
              {drainResult.processed?.length > 0 && <p className="text-muted">{drainResult.processed.map((p: Row) => `${p.queue} ${p.ok ? 'ok' : 'failed'}`).join(', ')}</p>}
            </div>
          )}
        </Card>
        {dead.length > 0 && (
          <Card className="divide-y divide-line">
            <div className="px-3 py-2 text-xs font-medium text-bad">Dead jobs (gave up after retries)</div>
            {dead.map((j) => <div key={j.id} className="px-3 py-2 text-xs"><div className="flex items-center gap-2"><Badge tone="bad">{j.queue}</Badge><span className="text-muted">#{j.id} · {relTime(j.finished_at)}</span></div><p className="mt-1 break-words text-muted">{j.last_error}</p></div>)}
          </Card>
        )}
      </Section>
    </div>
  );
}
