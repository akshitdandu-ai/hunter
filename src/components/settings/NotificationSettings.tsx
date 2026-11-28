'use client';
import { Mail, Send } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Section, Select, Switch, type Tone } from '@/components/ui/primitives';
import { ErrorState, LoadingState } from '@/components/common/states';
import { DigestPreview } from './DigestPreview';
import { NumberInput, SaveBar, SettingsBlock, ToggleChips, ToggleRow, useSettingsSection } from './ChipListEditor';
import { api } from '@/lib/client/api';
import { useAction, useApi } from '@/lib/client/hooks';
import { fmtDateTime, humanize, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';
import type { NotificationSettings as Notif } from '@/server/settings-schema';

const ALERTS: { id: Notif['alertTypes'][number]; label: string }[] = [
  { id: 'jobs', label: 'New jobs' }, { id: 'hiring_signals', label: 'Hiring signals' }, { id: 'proactive', label: 'Proactive opportunities' }, { id: 'funding_growth', label: 'Funding and growth' },
];
const N_TONE: Record<string, Tone> = { sent: 'good', failed: 'bad', skipped: 'warn', queued: 'info', pending: 'info' };

function timeZones(): string[] {
  try { return ((Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')) ?? []; } catch { return []; }
}

export function NotificationSettings({ settings, onSaved }: { settings: Notif; onSaved: (v: Notif) => void }) {
  const sys = useApi<Row>('/system');
  const list = useApi<Row[]>('/notifications');
  const [previewKey, setPreviewKey] = useState(0);
  const s = useSettingsSection<Notif>('notifications', settings, (v) => { onSaved(v); void sys.reload(); setPreviewKey((k) => k + 1); });
  const d = s.draft;
  const test = useAction(); const send = useAction();
  const [testResult, setTestResult] = useState<Row | null>(null);
  const [sendResult, setSendResult] = useState<Row | null>(null);
  const email = sys.data?.email as { provider: string | null; configured: boolean; to: string | null } | undefined;
  const zones = timeZones();

  return (
    <div className="space-y-6">
      <Card className={`flex items-start gap-3 px-4 py-3 text-xs ${email && !email.configured ? 'border-warn/40 bg-warn-soft text-warn' : ''}`}>
        <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="space-y-0.5">
          <div className="text-[13px] font-medium">Email provider</div>
          {sys.loading && !email && <p className="text-muted">Checking…</p>}
          {sys.error && !email && <p className="text-bad">Could not check: {sys.error}</p>}
          {email && (email.configured
            ? <p className="text-muted">Using <strong className="text-fg">{email.provider}</strong>. {email.to ? <>Saved destination: <strong className="text-fg">{email.to}</strong>.</> : 'No destination address is saved yet, so nothing can be sent.'}</p>
            : <p>No email provider is configured, so no email can be sent. Set <code className="font-mono">RESEND_API_KEY</code> or <code className="font-mono">SMTP_URL</code> in the server environment and restart. Digests and test emails are recorded as “skipped” until then.</p>)}
        </div>
      </Card>

      <SettingsBlock title="Instant alerts" description="Between digests, get one alert the first time a tracked opportunity reaches your alert score. Each opportunity alerts once, and only roles first seen in the last 7 days alert (so turning this on never floods you with the backlog).">
        <ToggleRow title="In-app alerts" description="Shows in the bell at the top of every page."><Switch checked={d.instantAlerts} onChange={(v) => s.patch({ instantAlerts: v })} label="In-app alerts" /></ToggleRow>
        <NumberInput label="Alert at score" min={50} max={100} value={d.instantMinScore} onChange={(n) => s.patch({ instantMinScore: n })} error={s.err('instantMinScore')} hint="85 and above is 'High priority' or better. Lower it to be alerted more often." />
        <ToggleRow title="Also email each alert" description="Sends a short email per alert using your configured provider. Off by default so your inbox stays quiet."><Switch checked={d.instantEmail} onChange={(v) => s.patch({ instantEmail: v })} label="Email each alert" /></ToggleRow>
      </SettingsBlock>

      <SettingsBlock title="Daily digest" description="A short email of what cleared your bar. It never pads: if nothing qualifies it says so, or is not sent at all.">
        <ToggleRow title="Digest enabled" description="Turn the scheduled digest on or off."><Switch checked={d.digestEnabled} onChange={(v) => s.patch({ digestEnabled: v })} label="Digest enabled" /></ToggleRow>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Send to (email address)"><Input type="email" value={d.emailTo} onChange={(e) => s.patch({ emailTo: e.target.value })} placeholder="you@example.com" autoComplete="email" /></Field>
          <Field label="Email provider" hint="Auto picks Resend or SMTP, whichever is configured on the server. None disables sending.">
            <Select value={d.provider} onChange={(e) => s.patch({ provider: e.target.value as Notif['provider'] })}><option value="auto">Auto</option><option value="resend">Resend</option><option value="smtp">SMTP</option><option value="none">None</option></Select></Field>
          <Field label="Frequency"><Select value={d.frequency} onChange={(e) => s.patch({ frequency: e.target.value as Notif['frequency'] })}><option value="daily">Every day</option><option value="weekdays">Weekdays only</option><option value="weekly">Weekly (Mondays)</option></Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Time (24h)"><Input type="time" value={d.digestTime} onChange={(e) => s.patch({ digestTime: e.target.value })} /></Field>
            <Field label="Time zone">
              <Input value={d.timezone} onChange={(e) => s.patch({ timezone: e.target.value })} list="tz-list" placeholder="Asia/Kolkata" />
              {zones.length > 0 && <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>}
            </Field>
          </div>
        </div>
        {(s.err('digestTime') || s.err('timezone') || s.err('emailTo')) && <p className="text-xs text-bad">{s.err('digestTime') ?? s.err('timezone') ?? s.err('emailTo')}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Minimum score" min={0} max={100} value={d.minScore} onChange={(n) => s.patch({ minScore: n })} error={s.err('minScore')} hint="Only items scoring at least this are included." />
          <NumberInput label="Maximum items" min={1} max={15} value={d.maxItems} onChange={(n) => s.patch({ maxItems: n })} error={s.err('maxItems')} hint="1–15 recommended actions per digest." />
        </div>
        <ToggleChips label="Include" options={ALERTS} value={d.alertTypes} onChange={(v) => s.patch({ alertTypes: v })} />
        <ToggleRow title="Skip if empty" description="If nothing clears your minimum score, do not send an email at all. The digest never fills space with weak items.">
          <Switch checked={d.skipIfEmpty} onChange={(v) => s.patch({ skipIfEmpty: v })} label="Skip if empty" /></ToggleRow>
        <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error} />
      </SettingsBlock>

      <Section title="Send now" hint="Both actions use your saved settings, not unsaved edits.">
        <Card className="space-y-3 px-4 py-3">
          <div className="flex flex-wrap gap-2">
            <Button loading={test.pending} onClick={() => test.run(async () => { setTestResult(await api<Row>('/notifications/test', { method: 'POST', body: {} })); void list.reload(); })}><Send className="size-3.5" />Send test email</Button>
            <Button loading={send.pending} onClick={() => send.run(async () => { setSendResult(await api<Row>('/digest/send', { method: 'POST', body: {} })); void list.reload(); })}><Send className="size-3.5" />Send digest now</Button>
          </div>
          {s.dirty && <p className="text-xs text-warn">You have unsaved changes. Save them first if you want them used.</p>}
          {testResult && <Result title="Test email" status={testResult.status} error={testResult.error} />}
          {sendResult && (sendResult.skipped
            ? <p role="status" className="rounded-md bg-surface-2 px-3 py-2 text-xs"><span className="font-medium">Digest not sent: </span>{sendResult.skipped}.</p>
            : <Result title={`Digest (${sendResult.count} ${sendResult.count === 1 ? 'company' : 'companies'})`} status={sendResult.notification?.status} error={sendResult.notification?.error} />)}
        </Card>
      </Section>

      <Section title="Digest preview"><DigestPreview refreshKey={previewKey} /></Section>

      <Section title="Recent notifications" hint="Every email attempt is recorded here with its outcome.">
        {list.loading && !list.data && <LoadingState rows={2} />}
        {list.error && !list.data && <ErrorState error={list.error} onRetry={list.reload} />}
        {list.data && (list.data.length === 0 ? <p className="text-xs text-muted">No notifications yet.</p> : (
          <Card className="divide-y divide-line">{list.data.map((n) => (
            <div key={n.id} className="px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2"><Badge tone={N_TONE[n.status] ?? 'neutral'}>{humanize(n.status)}</Badge><Badge>{humanize(n.kind)}</Badge><span className="min-w-0 truncate font-medium">{n.subject}</span><span className="ml-auto text-muted" title={fmtDateTime(n.created_at)}>{relTime(n.created_at)}</span></div>
              <p className="mt-0.5 text-muted">{n.to_address ? `To ${n.to_address}` : 'No recipient'}{n.provider ? ` via ${n.provider}` : ''}</p>
              {n.error && <p className="mt-0.5 break-words text-bad">{n.error}</p>}
            </div>))}</Card>))}
      </Section>
    </div>
  );
}

function Result({ title, status, error }: { title: string; status?: string; error?: string | null }) {
  const ok = status === 'sent';
  return (
    <p role="status" className={`rounded-md px-3 py-2 text-xs ${ok ? 'bg-good-soft text-good' : status === 'skipped' ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad'}`}>
      <span className="font-medium">{title}: {status ? humanize(status) : 'no result'}.</span>{error ? ` ${error}` : ''}{ok ? ' Check your inbox (and spam).' : ''}
    </p>
  );
}
