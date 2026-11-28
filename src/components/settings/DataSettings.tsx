'use client';
import { Download, FlaskConical, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Section, Select, Switch } from '@/components/ui/primitives';
import { ErrorState, LoadingState } from '@/components/common/states';
import { NumberInput, SaveBar, SettingsBlock, ToggleRow, useSettingsSection } from './ChipListEditor';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import type { Row } from '@/lib/client/types';
import type { AiSettings } from '@/server/settings-schema';

const PURGE_SCOPES: { id: string; label: string; what: string }[] = [
  { id: 'activities', label: 'Activity feed', what: 'All collected news and activity items and their raw records.' },
  { id: 'jobs', label: 'Jobs', what: 'All collected job listings.' },
  { id: 'signals', label: 'Signals', what: 'All detected hiring and growth signals.' },
  { id: 'outreach', label: 'Outreach drafts', what: 'All drafted messages, including ones you marked as sent.' },
  { id: 'discovery_rejected', label: 'Rejected discovery companies', what: 'Companies you rejected in Discover (they may be proposed again).' },
  { id: 'everything', label: 'Everything collected', what: 'Companies, contacts, jobs, activity, signals, opportunities, pipeline, drafts, notifications and run history. Settings, categories and source configuration are kept.' },
];

export function DataSettings({ settings, onSaved }: { settings: AiSettings; onSaved: (v: AiSettings) => void }) {
  const sys = useApi<Row>('/system');
  const s = useSettingsSection<AiSettings>('ai', settings, onSaved);
  const d = s.draft;
  const demo = useAction(); const purge = useAction();
  const [scope, setScope] = useState('activities');
  const [confirm, setConfirm] = useState('');
  const [purged, setPurged] = useState<{ scope: string; deleted: number } | null>(null);
  const ai = sys.data?.ai as { provider: string; configured: boolean; models: { fast: string; quality: string } | null } | undefined;
  const sel = PURGE_SCOPES.find((p) => p.id === scope)!;

  return (
    <div className="space-y-6">
      <Card className="flex items-start gap-3 border-info/30 bg-info-soft px-4 py-3 text-xs text-info">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p><strong>Your data stays in your own database.</strong> It is not shared or sold. Outreach is never sent automatically: drafts are text for you to copy. If an AI provider key is configured on the server, the text of public items being analysed and your profile facts are sent to that provider to produce summaries and drafts.</p>
      </Card>

      <SettingsBlock title="AI analysis" description="Optional. Used to summarise jobs, classify activity and write outreach drafts.">
        {sys.loading && !ai && <LoadingState rows={1} />}
        {sys.error && !ai && <ErrorState error={sys.error} onRetry={sys.reload} />}
        {ai && (
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={ai.configured ? 'good' : 'neutral'}>{ai.configured ? `Configured: ${ai.provider}` : 'Not configured'}</Badge>
              {ai.configured && ai.models && <span className="text-muted">Fast model <code className="font-mono">{ai.models.fast}</code> · quality model <code className="font-mono">{ai.models.quality}</code></span>}
            </div>
            {ai.configured
              ? <p className="text-muted">The key is read from the server environment. Models are chosen by the server; the limits below cap usage.</p>
              : <p className="text-muted">Without an API key everything runs <strong className="text-fg">rule-based</strong>: job and activity analysis use keyword heuristics instead of an AI summary, signals are extracted by rules, outreach drafts come from grounded templates, and AI-assisted company discovery is unavailable. Scoring itself is always rule-based and explainable. To enable AI, set <code className="font-mono">ANTHROPIC_API_KEY</code> (or <code className="font-mono">GEMINI_API_KEY</code>) in the server environment and restart. Keys are never entered here.</p>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Max AI calls per batch" min={0} max={500} value={d.maxCallsPerBatch} onChange={(n) => s.patch({ maxCallsPerBatch: n })} error={s.err('maxCallsPerBatch')} hint="Caps AI calls per collection or analysis run. 0 disables AI during runs." />
          <NumberInput label="Daily budget (USD)" min={0} step={0.5} value={d.dailyBudgetUsd} onChange={(n) => s.patch({ dailyBudgetUsd: n })} error={s.err('dailyBudgetUsd')} hint="Once today's estimated spend reaches this, the app falls back to rules. 0 means no daily cap." />
        </div>
        <ToggleRow title="Use AI for company activity" description="Summarise and classify news and posts."><Switch checked={d.useAiForActivities} onChange={(v) => s.patch({ useAiForActivities: v })} label="Use AI for company activity" /></ToggleRow>
        <ToggleRow title="Use AI for jobs" description="Read job descriptions for ownership, GTM scope and seniority."><Switch checked={d.useAiForJobs} onChange={(v) => s.patch({ useAiForJobs: v })} label="Use AI for jobs" /></ToggleRow>
        <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} issues={s.issues} error={s.error} />
      </SettingsBlock>

      <SettingsBlock title="Demo data" description="Fictional companies, jobs and news so you can explore the app. Every demo company is labelled “(Demo)” and marked as fictional. It is never mixed into real data silently.">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <FlaskConical className="size-4 text-muted" aria-hidden />
          <span>{sys.data ? (sys.data.demo ? 'Demo data is currently loaded.' : 'No demo data loaded.') : 'Checking…'}</span>
          <div className="ml-auto flex gap-2">
            <Button loading={demo.pending} disabled={!sys.data || sys.data.demo} onClick={() => demo.run(async () => { await api('/demo', { method: 'POST', body: {} }); toast('Demo data loaded (fictional, labelled)', 'success'); await sys.reload(); })}>Load demo data</Button>
            <Button variant="danger" loading={demo.pending} disabled={!sys.data || !sys.data.demo} onClick={() => demo.run(async () => { const r = await api<Row>('/demo', { method: 'DELETE' }); toast(`Removed ${r.removedCompanies ?? 0} demo company(ies)`, 'success'); await sys.reload(); })}>Remove demo data</Button>
          </div>
        </div>
      </SettingsBlock>

      <SettingsBlock title="Export" description="Download your data as one JSON file. It is generated on request and downloaded straight to your device; nothing is sent anywhere else.">
        <a href="/api/export" download className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"><Download className="size-3.5" aria-hidden />Download JSON export</a>
      </SettingsBlock>

      <Section title="Delete collected data">
        <Card className="space-y-3 border-bad/30 p-4">
          <p className="text-xs text-muted">Deleting is permanent. Export first if you might want the data back. Settings and sources are never deleted here.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What to delete" hint={sel.what}><Select value={scope} onChange={(e) => { setScope(e.target.value); setConfirm(''); setPurged(null); }}>{PURGE_SCOPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
            <Field label="Type DELETE to confirm"><Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" autoComplete="off" spellCheck={false} /></Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="danger" loading={purge.pending} disabled={confirm !== 'DELETE'} onClick={() => purge.run(async () => { const r = await api<{ deleted: number }>('/purge', { method: 'POST', body: { scope, confirm } }); setPurged({ scope: sel.label, deleted: r.deleted }); setConfirm(''); toast(`Deleted ${r.deleted} row(s)`, 'success'); await sys.reload(); })}><Trash2 className="size-3.5" />Delete {sel.label.toLowerCase()}</Button>
            {purged && <p role="status" className="text-xs text-good">{purged.scope}: deleted {purged.deleted} row(s).</p>}
          </div>
        </Card>
      </Section>
    </div>
  );
}
