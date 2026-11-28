'use client';
import { AlertTriangle, ArrowUpRight, FlaskConical, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, Section, Stat } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { OpportunityCard } from '@/components/opportunity/OpportunityCard';
import { OpportunityDrawer } from '@/components/opportunity/OpportunityDrawer';
import { SignalCard } from '@/components/opportunity/SignalCard';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import { STAGE_LABEL, fmtDate, hostOf, money, relTime, signalLabel } from '@/lib/client/format';
import type { Opportunity, Row } from '@/lib/client/types';

export default function RadarPage() {
  const q = useApi<Row>('/radar');
  const router = useRouter();
  const sp = useSearchParams();
  const [open, setOpen] = useState<string | null>(sp.get('open'));
  const demo = useAction();
  const d = q.data;

  const setStatus = async (o: Opportunity, status: string) => { try { await api(`/opportunities/${o.id}`, { method: 'PATCH', body: { status } }); toast(status === 'dismissed' ? 'Dismissed' : `Marked ${status}`, 'success'); await q.reload(); } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); } };

  if (q.loading && !d) return <LoadingState rows={6} />;
  if (q.error && !d) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!d) return null;
  const empty = d.counts.tracked === 0 && d.counts.review_queue === 0;
  const hasAny = d.highPriority.length + d.newJobs.length + d.proactive.length + d.hiringSignals.length + d.recentlyFunded.length + d.growth.length > 0;
  const formalTop = d.highPriority.filter((o: Opportunity) => o.kind === 'formal_job');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-lg font-semibold tracking-tight">Radar</h1><p className="text-xs text-muted">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · minimum alert score {d.minScore}</p></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Last 24 hours">
          <Stat label="New jobs · 24h" value={d.counts.jobs_24h} /><Stat label="Signals · 24h" value={d.counts.signals_24h} />
          <Stat label="Tracked companies" value={d.counts.tracked} /><Stat label="Awaiting review" value={d.counts.review_queue} />
        </div>
      </div>

      {empty && (
        <EmptyState title="Nothing is being tracked yet" icon={<ArrowUpRight className="size-6" />}
          body="The Radar fills as you add companies. Add a few you care about, import a CSV, or let Discover queue companies for your review. Collection runs on the schedule you set in Settings."
          action={<><Link href="/companies?new=1"><Button variant="primary"><Plus className="size-3.5" />Add a company</Button></Link><Link href="/companies?import=1"><Button><Upload className="size-3.5" />Import CSV</Button></Link><Link href="/discover"><Button>Open Discover</Button></Link>
            <Button loading={demo.pending} onClick={() => demo.run(async () => { await api('/demo', { method: 'POST', body: {} }); toast('Demo data loaded (fictional, labelled)', 'success'); router.refresh(); await q.reload(); })}><FlaskConical className="size-3.5" />Load labelled demo data</Button></>} />
      )}
      {!empty && !hasAny && <EmptyState title="Nothing relevant right now" body="That's a real result, not a loading problem: no tracked company currently clears your bar. Nothing is added to fill space. Check Activity for the raw feed, or widen your targeting in Settings." />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {d.highPriority.length > 0 && (
            <Section title="High-priority opportunities" hint={`Score ≥ ${Math.max(70, d.minScore)} — formal roles and proactive approaches, clearly labelled`}>
              <div className="space-y-2.5">{d.highPriority.map((o: Opportunity) => <OpportunityCard key={o.id} opp={o} onOpen={(x) => setOpen(x.id)} onStatus={setStatus} />)}</div>
            </Section>
          )}
          {d.newJobs.length > 0 && (
            <Section title="New relevant jobs" hint="Open roles at GTM-Manager level or above, first seen in the last 10 days" action={<Link href="/jobs" className="text-xs text-accent hover:underline">All jobs →</Link>}>
              <div className="space-y-2">{d.newJobs.filter((j: Row) => !formalTop.some((f: Opportunity) => f.id === j.id)).map((j: Row) => (
                <Card key={j.id} className="flex items-center gap-3 px-3 py-2.5">
                  <ScoreBadge score={j.score} band={j.band} />
                  <div className="min-w-0 flex-1"><button onClick={() => setOpen(j.id)} className="block max-w-full truncate text-left text-[13px] font-medium hover:text-accent">{j.title}</button>
                    <div className="truncate text-xs text-muted">{j.company_name} · {j.location_raw ?? j.hq_city} · {STAGE_LABEL[j.company_stage]} · {relTime(j.posted_at ?? j.first_seen_at)}</div></div>
                  <a href={j.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-[11px] text-muted hover:text-accent">{hostOf(j.url)}</a>
                </Card>))}
                {d.newJobs.every((j: Row) => formalTop.some((f: Opportunity) => f.id === j.id)) && <p className="text-xs text-muted">The new jobs are already shown above.</p>}</div>
            </Section>
          )}
          {d.proactive.length > 0 && (
            <Section title="Proactive opportunities" hint="Worth approaching even though there is no formal opening — evidence level shown on every card">
              <div className="space-y-2.5">{d.proactive.filter((o: Opportunity) => !d.highPriority.some((h: Opportunity) => h.id === o.id)).map((o: Opportunity) => <OpportunityCard key={o.id} opp={o} onOpen={(x) => setOpen(x.id)} onStatus={setStatus} />)}
                {d.proactive.every((o: Opportunity) => d.highPriority.some((h: Opportunity) => h.id === o.id)) && <p className="text-xs text-muted">Your proactive opportunities are already shown in the high-priority list above.</p>}</div>
            </Section>
          )}
        </div>

        <div className="space-y-6">
          {(d.followUps.length > 0 || d.interviews.length > 0) && (
            <Section title="Pipeline — due soon" action={<Link href="/outreach" className="text-xs text-accent hover:underline">Pipeline →</Link>}>
              <Card className="divide-y divide-line">{d.followUps.map((f: Row) => <div key={f.id} className="flex items-center gap-2 px-3 py-2 text-xs"><Badge tone="warn">Follow up</Badge><span className="font-medium">{f.company_name}</span><span className="truncate text-muted">{f.role_title}</span><span className="ml-auto text-muted">{relTime(f.next_follow_up_at)}</span></div>)}
                {d.interviews.map((f: Row, i: number) => <div key={i} className="flex items-center gap-2 px-3 py-2 text-xs"><Badge tone="good">Interview</Badge><span className="font-medium">{f.company_name}</span><span className="ml-auto text-muted">{fmtDate(f.at)}</span></div>)}</Card>
            </Section>
          )}
          {d.hiringSignals.length > 0 && <Section title="Newly detected hiring signals" hint="Last 3 weeks · deduplicated per company"><div className="space-y-2">{d.hiringSignals.map((s: Row) => <SignalCard key={s.id} signal={s} showCompany dense />)}</div></Section>}
          {d.recentlyFunded.length > 0 && (
            <Section title="Recently funded target companies" hint="Funding in the last 120 days">
              <Card className="divide-y divide-line">{d.recentlyFunded.map((f: Row) => (
                <Link key={`${f.id}${f.round}`} href={`/companies/${f.id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-surface-2">
                  <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{f.name}</div><div className="truncate text-xs text-muted">{signalLabel(`funding_${f.round}`) || f.round} {f.amount_text ? `· ${f.amount_text}` : money(f.amount_usd) ? `· ${money(f.amount_usd)}` : ''} · {f.investors?.slice(0, 2).join(', ') || 'investors n/a'}</div></div>
                  <div className="text-right text-[11px] text-muted">{fmtDate(f.announced_on)}{!f.verified && <div className="text-warn">unverified</div>}</div>
                </Link>))}</Card>
            </Section>
          )}
          {d.growth.length > 0 && <Section title="Companies showing growth signals" hint="Launches, expansion, customers, leadership — last 30 days"><div className="space-y-2">{d.growth.map((s: Row) => <SignalCard key={s.id} signal={s} showCompany dense />)}</div></Section>}
          {(d.attention.length > 0 || d.system.sources.problems > 0) && (
            <Section title="Needs attention">
              <div className="space-y-2">
                {d.attention.map((a: Row) => (
                  <Card key={a.company_id} className="border-bad/30 px-3 py-2"><div className="flex items-center gap-2"><AlertTriangle className="size-3.5 text-bad" /><Link href={`/companies/${a.company_id}`} className="text-[13px] font-medium hover:underline">{a.company_name}</Link><Badge tone="bad">{signalLabel(a.signal_type)}</Badge></div>
                    <p className="mt-1 text-xs text-muted">{a.summary} <span className="text-faint">· confidence {Math.round(a.confidence * 100)}% · {relTime(a.occurred_at)}. One signal does not disqualify a company; it lowers priority and stability.</span></p></Card>))}
                {d.system.sources.problems > 0 && <Card className="px-3 py-2 text-xs"><span className="font-medium">{d.system.sources.problems} data source(s) failing</span> — <Link href="/settings?tab=sources" className="text-accent hover:underline">see source health</Link></Card>}
              </div>
            </Section>
          )}
          <Section title="System">
            <Card className="space-y-1.5 px-3 py-2.5 text-xs">
              <Row2 k="Background worker" v={d.system.worker.alive ? 'Running' : 'Offline — scheduled collection not active'} tone={d.system.worker.alive ? 'good' : 'warn'} />
              <Row2 k="AI analysis" v={d.system.ai.configured ? d.system.ai.provider : 'Rule-based (no AI key)'} tone={d.system.ai.configured ? 'good' : 'neutral'} />
              <Row2 k="Email digest" v={d.system.email.provider ? `${d.system.email.provider}${d.system.email.to ? '' : ' — no recipient set'}` : 'Not configured'} tone={d.system.email.provider && d.system.email.to ? 'good' : 'warn'} />
              <Row2 k="Sources" v={`${d.system.sources.active} active · ${d.system.sources.notConnected} not connected · ${d.system.sources.restricted} restricted`} tone="neutral" />
            </Card>
          </Section>
        </div>
      </div>
      <OpportunityDrawer id={open} onClose={() => setOpen(null)} onChanged={q.reload} />
    </div>
  );
}

function Row2({ k, v, tone }: { k: string; v: string; tone: 'good' | 'warn' | 'neutral' }) {
  return <div className="flex items-center justify-between gap-3"><span className="text-muted">{k}</span><Badge tone={tone}>{v}</Badge></div>;
}
