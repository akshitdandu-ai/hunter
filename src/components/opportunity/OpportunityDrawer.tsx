'use client';
import { ExternalLink, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Drawer, Select, Tabs } from '@/components/ui/primitives';
import { ErrorState, LoadingState, EmptyState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { ScoreBreakdown } from '@/components/common/ScoreBreakdown';
import { SignalCard } from './SignalCard';
import { OutreachDraftCard } from './OutreachDrafts';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import { EVIDENCE_LABEL, STAGE_LABEL, fmtDate, hostOf, humanize } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

export function OpportunityDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const q = useApi<Row>(id ? `/opportunities/${id}` : null);
  const [tab, setTab] = useState<'overview' | 'score' | 'signals' | 'outreach'>('overview');
  const [contactId, setContactId] = useState('');
  const gen = useAction(); const stat = useAction(); const pipe = useAction();
  const o = q.data;

  const setStatus = (status: string) => stat.run(async () => { await api(`/opportunities/${id}`, { method: 'PATCH', body: { status } }); await q.reload(); onChanged?.(); });
  const generate = () => gen.run(async () => {
    const r = await api(`/opportunities/${id}/outreach`, { method: 'POST', body: { contactId: contactId || undefined } });
    toast(r.generator === 'ai' ? 'Drafts written by AI (guardrails passed)' : 'Drafts created from grounded templates', 'success'); await q.reload(); setTab('outreach');
  });
  const addPipeline = () => pipe.run(async () => { await api(`/opportunities/${id}/pipeline`, { method: 'POST', body: {} }); toast('Added to your pipeline — see Outreach', 'success'); await q.reload(); onChanged?.(); });

  return (
    <Drawer open={!!id} onClose={onClose} width="max-w-2xl" title={o ? <span className="flex items-center gap-2"><ScoreBadge score={o.score} band={o.band} />{o.company_name}</span> : 'Opportunity'}>
      {q.loading && !o && <LoadingState rows={5} />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {o && (
        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={o.kind === 'proactive' ? 'info' : 'good'}>{o.kind === 'proactive' ? 'Proactive — no formal listing' : 'Open role'}</Badge>
              <Badge tone="accent">{EVIDENCE_LABEL[o.evidence_level]}</Badge>
              <Badge>{humanize(o.confidence_level)} confidence</Badge>
              <Badge>{STAGE_LABEL[o.company_stage] ?? o.company_stage}</Badge>
              {o.hq_city && <Badge>{o.hq_city}</Badge>}
            </div>
            <h2 className="mt-2 text-base font-semibold">{o.job?.title ?? o.title}</h2>
            {o.job?.url && <a href={o.job.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs text-accent hover:underline">Original posting ({hostOf(o.job.url)})<ExternalLink className="size-3" /></a>}
            {o.kind === 'proactive' && <p className="mt-2 rounded-md bg-info-soft px-3 py-2 text-xs text-info">There is no evidence of an open role here. This is {o.evidence_level === 'explicit_hiring_intent' ? 'based on explicit hiring statements' : 'an inference from public signals'}; approach it as an introduction, not an application.</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {['saved', 'shortlisted', 'contacted', 'dismissed'].map((s) => <Button key={s} size="sm" variant={o.status === s ? 'primary' : 'secondary'} loading={stat.pending} onClick={() => setStatus(o.status === s ? 'new' : s)}>{humanize(s)}</Button>)}
            <Button size="sm" loading={pipe.pending} onClick={addPipeline}>Add to pipeline</Button>
            <Link href={`/companies/${o.company_id}`} className="ml-auto inline-flex h-7 items-center text-xs text-accent hover:underline">Company profile →</Link>
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Overview' }, { id: 'score', label: 'Why this score' }, { id: 'signals', label: 'Signals', count: o.signals.length }, { id: 'outreach', label: 'Outreach', count: o.outreach.length }]} />
          {tab === 'overview' && (
            <div className="space-y-3 text-[13px] leading-relaxed">
              {o.why_interesting && <div><h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Why it matters</h3><p>{o.why_interesting}</p></div>}
              {o.suggested_approach && <div><h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Suggested approach</h3><p>{o.suggested_approach}</p></div>}
              {o.suggested_action && <div><h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Suggested action</h3><p>{o.suggested_action}</p></div>}
              {o.job && (
                <div><h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Role</h3>
                  <p className="text-muted">{o.job.ai_summary}</p>
                  {o.job.concerns?.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-warn">{o.job.concerns.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>}</div>
              )}
              {o.stability_assessment && <div><h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted">Company stability <span className="font-normal normal-case">(inferred)</span></h3><p className="text-muted">{o.stability_assessment}</p></div>}
              <div><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">People</h3>
                {o.contacts.length ? <ul className="space-y-1">{o.contacts.slice(0, 6).map((c: Row) => (
                  <li key={c.id} className="flex items-center gap-2 text-xs"><span className="font-medium">{c.name}</span><span className="text-muted">{c.title}</span>{c.id === o.recommended_contact_id && <Badge tone="accent">Recommended</Badge>}{c.profile_url && <a href={c.profile_url} target="_blank" rel="noopener noreferrer" className="ml-auto text-accent hover:underline">profile</a>}</li>))}</ul>
                  : <p className="text-xs text-muted">No contacts on record yet. Add a founder or hiring manager on the company page — contacts are never invented.</p>}</div>
              <p className="text-[11px] text-faint">First detected {fmtDate(o.first_detected_at)} · scoring model {o.model_version}</p>
            </div>
          )}
          {tab === 'score' && (o.latest ? <ScoreBreakdown breakdown={o.latest.breakdown} score={o.score} /> : <EmptyState title="Not scored yet" />)}
          {tab === 'signals' && (o.signals.length ? <div className="space-y-2">{o.signals.map((s: Row) => <SignalCard key={s.id} signal={s} />)}</div> : <EmptyState title="No linked signals" body="This opportunity has no supporting signals recorded." />)}
          {tab === 'outreach' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-line bg-surface-2 p-3">
                <label className="min-w-40 flex-1 space-y-1 text-xs"><span className="font-medium text-muted">Write to</span>
                  <Select value={contactId} onChange={(e) => setContactId(e.target.value)}><option value="">{o.contacts.find((c: Row) => c.id === o.recommended_contact_id)?.name ?? 'No specific person (generic)'} (recommended)</option>{o.contacts.map((c: Row) => <option key={c.id} value={c.id}>{c.name}{c.title ? ` — ${c.title}` : ''}</option>)}</Select></label>
                <Button variant="primary" loading={gen.pending} onClick={generate}><Sparkles className="size-3.5" />Generate drafts</Button>
              </div>
              <p className="text-[11px] text-muted">Drafts reference one real signal, use only the facts in your profile, and pass guardrails (no flattery, no invented familiarity). <strong>Nothing is sent automatically.</strong></p>
              {gen.error && <ErrorState error={gen.error} />}
              {o.outreach.length === 0 ? <EmptyState title="No drafts yet" body="Generate drafts to get a connection request, follow-up, founder and hiring-manager messages, an email and a follow-up." /> : <div className="space-y-2">{o.outreach.map((d: Row) => <OutreachDraftCard key={d.id} draft={d} onChange={q.reload} />)}</div>}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
