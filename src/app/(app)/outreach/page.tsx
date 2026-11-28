'use client';
import { CalendarClock, Inbox, Plus, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Section, Stat, Tabs } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { OutreachDraftCard } from '@/components/opportunity/OutreachDrafts';
import { OpportunityDrawer } from '@/components/opportunity/OpportunityDrawer';
import { PipelineBoard } from '@/components/pipeline/PipelineBoard';
import { PIPELINE_STAGE_LABEL } from '@/components/pipeline/PipelineCard';
import { AddToPipelineModal, PipelineDrawer } from '@/components/pipeline/PipelineDrawer';
import { api, qs } from '@/lib/client/api';
import { toast, useApi, useUrlState, type Query } from '@/lib/client/hooks';
import { fmtDate, fmtDateTime, relTime } from '@/lib/client/format';
import type { Row } from '@/lib/client/types';

type Tab = 'pipeline' | 'drafts';

export default function OutreachPage() {
  const url = useUrlState();
  const tab: Tab = url.get('tab') === 'drafts' ? 'drafts' : 'pipeline';
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(url.get('open') || null);
  const pipe = useApi<Row>('/pipeline');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-lg font-semibold tracking-tight">Outreach</h1><p className="text-xs text-muted">Your pipeline of roles and approaches, and the message drafts behind them.</p></div>
        <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-3.5" />Add to pipeline</Button>
      </div>

      <div role="note" className="flex items-start gap-2.5 rounded-lg border border-info/30 bg-info-soft px-3 py-2.5 text-xs text-info">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p><strong>Nothing is sent automatically.</strong> GTM Radar only writes drafts. You copy a draft, send it yourself on LinkedIn or email, and then mark it as sent so the pipeline stays accurate.</p>
      </div>

      <Tabs value={tab} onChange={(t) => url.set({ tab: t === 'pipeline' ? '' : t })} tabs={[{ id: 'pipeline', label: 'Pipeline', count: pipe.data?.overview?.total }, { id: 'drafts', label: 'Drafts' }]} />

      {tab === 'pipeline' ? <PipelineTab q={pipe} onOpen={setOpen} onAdd={() => setAdding(true)} /> : <DraftsTab />}

      <PipelineDrawer id={open} onClose={() => setOpen(null)} onChanged={pipe.reload} />
      <AddToPipelineModal open={adding} onClose={() => setAdding(false)} onCreated={(r) => { void pipe.reload(); setOpen(r.id); }} />
    </div>
  );
}

function PipelineTab({ q, onOpen, onAdd }: { q: Query<Row>; onOpen: (id: string) => void; onAdd: () => void }) {
  const [movingId, setMovingId] = useState<string | null>(null);
  const d = q.data;
  if (q.loading && !d) return <LoadingState rows={5} />;
  if (q.error && !d) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!d) return null;
  const { records, overview } = d as { records: Row[]; overview: Row };

  const move = async (r: Row, stage: string) => {
    if (r.stage === stage) return;
    const prev = d;
    q.setData({ ...d, records: records.map((x) => (x.id === r.id ? { ...x, stage, stage_changed_at: new Date().toISOString() } : x)) });
    setMovingId(r.id);
    try {
      await api(`/pipeline/${r.id}`, { method: 'PATCH', body: { stage } });
      toast(`${r.company_name} moved to ${PIPELINE_STAGE_LABEL[stage]}`, 'success');
    } catch (e) { q.setData(prev); toast(e instanceof Error ? e.message : 'Could not move the record', 'error'); }
    finally { setMovingId(null); await q.reload(); }
  };

  return (
    <div className="space-y-5">
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Pipeline overview">
        <Stat label="Active" value={overview.active} hint="Identified through offer" />
        <Stat label="Total records" value={overview.total} />
        <Stat label="Follow-ups due" value={overview.followUps.length} hint="Overdue or within 3 days" />
        <Stat label="Upcoming interviews" value={overview.interviews.length} />
      </div>

      {(overview.followUps.length > 0 || overview.interviews.length > 0) && (
        <Section title="Coming up">
          <Card className="divide-y divide-line">
            {overview.followUps.map((f: Row) => {
              const late = new Date(f.next_follow_up_at).getTime() <= Date.now();
              return (
                <button key={`f${f.id}`} type="button" onClick={() => onOpen(f.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-surface-2">
                  <Badge tone={late ? 'bad' : 'warn'}><CalendarClock className="size-3" aria-hidden />{late ? 'Follow-up overdue' : 'Follow up'}</Badge>
                  <span className="font-medium">{f.company_name}</span><span className="truncate text-muted">{f.role_title}</span>
                  <span className="ml-auto shrink-0 text-muted">{fmtDate(f.next_follow_up_at)} · {relTime(f.next_follow_up_at)}</span>
                </button>
              );
            })}
            {overview.interviews.map((f: Row, i: number) => (
              <button key={`i${f.id}${i}`} type="button" onClick={() => onOpen(f.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-surface-2">
                <Badge tone="good">Interview</Badge><span className="font-medium">{f.company_name}</span><span className="truncate text-muted">{f.role_title}</span>
                <span className="ml-auto shrink-0 text-muted">{fmtDateTime(f.at)}</span>
              </button>
            ))}
          </Card>
        </Section>
      )}

      {records.length === 0 ? (
        <EmptyState title="Your pipeline is empty" icon={<Inbox className="size-6" />}
          body={<>Add a role or approach from an opportunity (the “Add to pipeline” button in its drawer), or add one manually. Records move across the board as you progress, and every change is kept in a timeline.</>}
          action={<><Button variant="primary" onClick={onAdd}><Plus className="size-3.5" />Add to pipeline</Button><Link href="/radar"><Button>Open Radar</Button></Link></>} />
      ) : (
        <Section title="Board" hint="Drag a card to another column, or use the stage menu on the card. Click a role title to open the record.">
          <PipelineBoard records={records} onOpen={(r) => onOpen(r.id)} onMove={move} movingId={movingId} />
        </Section>
      )}
    </div>
  );
}

const STATUS_FILTERS: { id: string; label: string }[] = [{ id: '', label: 'All' }, { id: 'draft', label: 'Draft' }, { id: 'approved', label: 'Approved' }, { id: 'sent_manually', label: 'Sent by you' }, { id: 'discarded', label: 'Discarded' }];

function DraftsTab() {
  const url = useUrlState();
  const status = url.get('status');
  const q = useApi<Row[]>(`/outreach${qs({ status })}`);
  const [opp, setOpp] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter drafts by status">
        {STATUS_FILTERS.map((s) => <Button key={s.id} size="sm" variant={status === s.id ? 'primary' : 'secondary'} aria-pressed={status === s.id} onClick={() => url.set({ status: s.id })}>{s.label}</Button>)}
        {q.data && <span className="ml-auto text-xs text-muted tabular">{q.data.length} draft{q.data.length === 1 ? '' : 's'}</span>}
      </div>
      {q.loading && !q.data && <LoadingState rows={3} />}
      {q.error && !q.data && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && q.data.length === 0 && (
        <EmptyState title={status ? 'No drafts with this status' : 'No drafts yet'} icon={<Inbox className="size-6" />}
          body={status ? 'Try another status, or clear the filter.' : <>Drafts are created from an opportunity: open one on the Radar or Jobs page, go to its Outreach tab and choose Generate drafts. Each draft cites a real signal and uses only the facts in your profile. <strong>Drafts are never sent automatically.</strong> You copy them and send them yourself.</>}
          action={status ? <Button onClick={() => url.set({ status: '' })}>Show all drafts</Button> : <Link href="/radar"><Button>Open Radar</Button></Link>} />
      )}
      {q.data && q.data.length > 0 && (
        <div className="space-y-3">
          {q.data.map((d) => (
            <div key={d.id} className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-xs">
                <Link href={`/companies/${d.company_id}`} className="text-[13px] font-medium hover:text-accent hover:underline">{d.company_name}</Link>
                {d.contact_name ? <span className="text-muted">to {d.contact_name}{d.contact_title ? `, ${d.contact_title}` : ''}</span> : <span className="text-faint">no specific contact</span>}
                {d.opportunity_id && <button type="button" onClick={() => setOpp(d.opportunity_id)} className="ml-auto text-accent hover:underline">{d.opportunity_title ? `Opportunity: ${d.opportunity_title}` : 'View opportunity'}</button>}
              </div>
              <OutreachDraftCard draft={d} onChange={q.reload} />
            </div>
          ))}
        </div>
      )}
      <OpportunityDrawer id={opp} onClose={() => setOpp(null)} onChanged={q.reload} />
    </div>
  );
}
