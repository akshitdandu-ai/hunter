'use client';
import { ArrowLeft, ListPlus, Pencil, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Field, Input, Section, Select, Switch, Tabs, Textarea } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { ScoreBadge } from '@/components/common/ScoreBadge';
import { OpportunityCard } from '@/components/opportunity/OpportunityCard';
import { OpportunityDrawer } from '@/components/opportunity/OpportunityDrawer';
import { SignalCard } from '@/components/opportunity/SignalCard';
import { CompanyForm } from '@/components/company/CompanyForm';
import { ExtLink, FitFactors, ListsModal, ROUND_LABEL, TRACKING_LABEL, TrackingBadge, errText, safeHref } from '@/components/company/CompanyCard';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi, useUrlState } from '@/lib/client/hooks';
import { STAGE_LABEL, fmtDate, hostOf, humanize, money, pct, relTime } from '@/lib/client/format';
import type { Opportunity, Row } from '@/lib/client/types';

type TabId = 'overview' | 'jobs' | 'signals' | 'funding' | 'people' | 'sources';

export default function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const u = useUrlState();
  const q = useApi<Row>(`/companies/${id}`);
  const lists = useApi<Row[]>('/lists');
  const categories = useApi<Row[]>('/categories');
  const [editing, setEditing] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [openOpp, setOpenOpp] = useState<string | null>(null);
  const [enrichResult, setEnrichResult] = useState<Row | null>(null);
  const enrich = useAction(); const refresh = useAction(); const status = useAction(); const danger = useAction();
  const c = q.data;

  const reloadAll = async () => { await Promise.all([q.reload(), lists.reload()]); };

  if (q.loading && !c) return <LoadingState rows={5} />;
  if (q.error && !c) {
    return (
      <div className="space-y-3">
        <Link href="/companies" className="inline-flex items-center gap-1 text-xs text-accent hover:underline"><ArrowLeft className="size-3" />All companies</Link>
        <ErrorState error={/not found/i.test(q.error) ? 'This company was not found. It may have been deleted, or the link is wrong.' : q.error} onRetry={/not found/i.test(q.error) ? undefined : q.reload} />
      </div>
    );
  }
  if (!c) return null;

  const tab = (['overview', 'jobs', 'signals', 'funding', 'people', 'sources'].includes(u.get('tab')) ? u.get('tab') : 'overview') as TabId;
  const prov: Row = c.field_provenance ?? {};
  const bd: Row | null = c.fit_breakdown ?? null;
  const cats: Row[] = c.categories ?? []; const mine: Row[] = c.lists ?? [];
  const openJobs = (c.jobs ?? []).filter((j: Row) => j.status === 'open').length;

  const setTracking = (tracking_status: string) => status.run(async () => { const r = await api<Row>(`/companies/${id}`, { method: 'PATCH', body: { tracking_status } }); q.setData(r); toast(`Status: ${TRACKING_LABEL[tracking_status]}`, 'success'); });
  const doEnrich = () => enrich.run(async () => { const r = await api<Row>(`/companies/${id}/enrich`, { method: 'POST', body: {} }); setEnrichResult(r); await q.reload(); });
  const doRefresh = () => refresh.run(async () => { const r = await api<Row>(`/companies/${id}/refresh`, { method: 'POST', body: {} }); toast(`Scores refreshed: fit ${r.fit}, stability ${r.stability} (inferred), ${r.formal} formal role opportunit${r.formal === 1 ? 'y' : 'ies'}`, 'success'); await q.reload(); });
  const doDelete = () => {
    if (!window.confirm(`Permanently delete ${c.name}? This also deletes its jobs, signals, contacts, funding and opportunities. This cannot be undone.`)) return;
    void danger.run(async () => { await api(`/companies/${id}`, { method: 'DELETE' }); toast(`${c.name} deleted`, 'success'); router.push('/companies'); });
  };
  const statusOptions = Array.from(new Set(['priority', 'tracking', 'watchlist', 'archived', c.tracking_status]));

  return (
    <div className="space-y-5">
      <Link href="/companies" className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent"><ArrowLeft className="size-3" />All companies</Link>

      {/* ── header ── */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{c.name}</h1>
              <TrackingBadge status={c.tracking_status} />
              <Badge title={prov.stage?.verified ? 'Stage confirmed' : 'Stage is not verified'}>{STAGE_LABEL[c.stage] ?? c.stage}{c.stage !== 'unknown' && !prov.stage?.verified ? ' · unverified' : ''}</Badge>
              {c.data_origin === 'ai_suggested' && <Badge tone="warn"><Sparkles className="size-3" aria-hidden />AI-suggested — unverified</Badge>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {c.website && <ExtLink href={c.website}>Website · {hostOf(c.website)}</ExtLink>}
              {c.linkedin_url && <ExtLink href={c.linkedin_url}>LinkedIn</ExtLink>}
              {c.careers_url && <ExtLink href={c.careers_url}>Careers</ExtLink>}
              {c.hq_city && <span className="text-muted">{[c.hq_city, c.hq_country].filter(Boolean).join(', ')}</span>}
              {!c.website && !c.linkedin_url && !c.careers_url && <span className="text-muted">No links on record. Add them with Edit.</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-muted">Status
              <Select value={c.tracking_status} disabled={status.pending} onChange={(e) => setTracking(e.target.value)} className="w-auto" aria-label="Tracking status">
                {statusOptions.map((s) => <option key={s} value={s}>{TRACKING_LABEL[s] ?? humanize(s)}</option>)}
              </Select>
            </label>
            <Button size="sm" onClick={() => setEditing(true)}><Pencil className="size-3.5" />Edit</Button>
            <Button size="sm" onClick={() => setListsOpen(true)}><ListPlus className="size-3.5" />Lists</Button>
            <Button size="sm" loading={enrich.pending} onClick={doEnrich} title="Reads the company's own website and fills only empty fields"><Sparkles className="size-3.5" />Enrich from website</Button>
            <Button size="sm" loading={refresh.pending} onClick={doRefresh}><RefreshCw className="size-3.5" />Refresh scores</Button>
          </div>
        </div>

        {enrichResult && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-md border border-line bg-surface-2/50 px-3 py-2 text-xs">
            <div>
              {enrichResult.skipped
                ? <><span className="font-medium">Enrichment skipped:</span> <span className="text-muted">{enrichResult.skipped}</span></>
                : enrichResult.updated?.length
                  ? <><span className="font-medium">Updated:</span> {enrichResult.updated.map(humanize).join(', ')}{enrichResult.categories?.length ? <> · categories: {enrichResult.categories.join(', ')}</> : null}<span className="text-muted"> · read by {enrichResult.source === 'ai' ? 'an AI model (fields it inferred are marked unverified)' : 'rule-based extraction'}. Existing values were not overwritten.</span></>
                  : <span className="text-muted">Nothing new to fill: the website did not state anything for the fields that are still empty{enrichResult.categories?.length ? `, but categories were set: ${enrichResult.categories.join(', ')}` : ''}.</span>}
            </div>
            <button className="shrink-0 text-muted hover:text-fg" onClick={() => setEnrichResult(null)} aria-label="Dismiss">✕</button>
          </div>
        )}

        {/* scores */}
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="p-3">
            <div className="flex items-center gap-3">
              <ScoreBadge score={c.fit_score} size="lg" showBand />
              <div className="text-xs text-muted"><div className="font-medium text-fg">Company fit</div>{c.fit_confidence != null ? `Data confidence ${pct(c.fit_confidence)}` : 'Not scored yet'}</div>
            </div>
            <details className="mt-2 group">
              <summary className="cursor-pointer text-xs text-accent hover:underline">Why this fit</summary>
              <div className="mt-2"><FitFactors breakdown={bd} /></div>
            </details>
          </Card>
          <Card className="p-3">
            <div className="flex items-center gap-2"><span className="text-[13px] font-medium">Stability</span><Badge tone="warn" title="Estimated from public signals; not a fact about the company's finances.">inferred</Badge>{c.stability_score != null && <span className="text-sm font-semibold tabular">{c.stability_score}/100</span>}</div>
            <p className="mt-1 text-xs text-muted">{c.stability_assessment ?? 'Not assessed yet. Use “Refresh scores”.'}</p>
            {Array.isArray(bd?.stability) && bd.stability.length > 0 && (
              <details className="mt-2"><summary className="cursor-pointer text-xs text-accent hover:underline">What it is based on</summary>
                <ul className="mt-1.5 space-y-0.5 text-xs">{bd.stability.map((f: Row, i: number) => <li key={i}><span className="inline-block w-10 text-right tabular">{f.points > 0 ? '+' : ''}{f.points}</span> <span className="font-medium">{f.label}</span>{f.note && <span className="text-muted"> — {f.note}</span>}</li>)}</ul>
              </details>
            )}
          </Card>
        </div>
      </header>

      <Tabs<TabId> value={tab} onChange={(t) => u.set({ tab: t === 'overview' ? '' : t })} tabs={[
        { id: 'overview', label: 'Overview' }, { id: 'jobs', label: 'Opportunities & jobs', count: (c.opportunities?.length ?? 0) + openJobs },
        { id: 'signals', label: 'Signals & activity', count: (c.signals?.length ?? 0) }, { id: 'funding', label: 'Funding', count: c.funding?.length ?? 0 },
        { id: 'people', label: 'People', count: c.contacts?.length ?? 0 }, { id: 'sources', label: 'Sources', count: c.sources?.length ?? 0 },
      ]} />

      <div role="tabpanel">
        {tab === 'overview' && <Overview c={c} prov={prov} cats={cats} mine={mine} onSaved={(r) => q.setData(r)} />}
        {tab === 'jobs' && <OppsJobs c={c} onOpen={setOpenOpp} onChanged={q.reload} />}
        {tab === 'signals' && <SignalsActivity c={c} />}
        {tab === 'funding' && <Funding c={c} onChanged={q.reload} />}
        {tab === 'people' && <People c={c} onChanged={q.reload} />}
        {tab === 'sources' && <Sources c={c} onChanged={q.reload} />}
      </div>

      <Section title="Danger zone" className="pt-4">
        <Card className="flex flex-wrap items-center justify-between gap-3 border-bad/30 p-3">
          <p className="max-w-xl text-xs text-muted">Archiving hides {c.name} from the default list and stops it from creating opportunities; you can restore it. Deleting removes the company and everything attached to it for good.</p>
          <div className="flex gap-2">
            <Button size="sm" loading={status.pending} onClick={() => { if (c.tracking_status === 'archived' || window.confirm(`Archive ${c.name}?`)) void setTracking(c.tracking_status === 'archived' ? 'tracking' : 'archived'); }}>{c.tracking_status === 'archived' ? 'Restore' : 'Archive'}</Button>
            <Button size="sm" variant="danger" loading={danger.pending} onClick={doDelete}><Trash2 className="size-3.5" />Delete company</Button>
          </div>
        </Card>
      </Section>

      {editing && <CompanyForm open onClose={() => setEditing(false)} company={c} categories={categories.data ?? []} lists={lists.data ?? []} onSaved={() => { void reloadAll(); }} />}
      {listsOpen && <ListsModal open onClose={() => setListsOpen(false)} company={c} lists={lists.data ?? []} onChanged={() => { void reloadAll(); }} />}
      <OpportunityDrawer id={openOpp} onClose={() => setOpenOpp(null)} onChanged={q.reload} />
    </div>
  );
}

// ───────────────────────── provenance ─────────────────────────

const srcLabel = (s?: string | null) => {
  if (!s) return '';
  if (s === 'manual' || s === 'user') return 'entered by you';
  if (s === 'import') return 'CSV import';
  return safeHref(s) ? hostOf(s) : s;
};

/** Verified (✓ + source) vs unverified/inferred. A value with no provenance record is shown as unverified, never as fact. */
function Prov({ prov, field, has }: { prov: Row; field: string; has: boolean }) {
  if (!has) return null;
  const p = prov[field];
  const src = srcLabel(p?.source);
  if (p?.verified) return <Badge tone="good" title={p.source ? `Source: ${p.source}` : 'Verified'}>✓ verified{src ? ` · ${src}` : ''}</Badge>;
  return <Badge tone="warn" title={p?.source ? `Source: ${p.source}` : 'No source recorded'}>unverified · inferred{src ? ` · ${src}` : ''}</Badge>;
}

// ───────────────────────── overview ─────────────────────────

const FIELDS: [string, string][] = [['description', 'Description'], ['product_description', 'Product'], ['business_model', 'Business model'], ['target_customers', 'Target customers'], ['positioning', 'Positioning'], ['gtm_model', 'GTM model']];

function Overview({ c, prov, cats, mine, onSaved }: { c: Row; prov: Row; cats: Row[]; mine: Row[]; onSaved: (r: Row) => void }) {
  const [notes, setNotes] = useState<string>(c.notes ?? '');
  useEffect(() => setNotes(c.notes ?? ''), [c.notes]);
  const save = useAction();
  const dirty = notes !== (c.notes ?? '');
  const facts: [string, string, React.ReactNode, boolean][] = [
    ['hq_city', 'HQ', [c.hq_city, c.hq_country].filter(Boolean).join(', '), !!c.hq_city],
    ['founded_year', 'Founded', c.founded_year, !!c.founded_year],
    ['employee_count', 'Team size', c.employee_count ?? c.employee_size_range, !!(c.employee_count ?? c.employee_size_range)],
    ['stage', 'Stage', STAGE_LABEL[c.stage], c.stage !== 'unknown'],
    ['website', 'Website', c.website ? hostOf(c.website) : null, !!c.website],
    ['linkedin_url', 'LinkedIn', c.linkedin_url ? hostOf(c.linkedin_url) : null, !!c.linkedin_url],
    ['careers_url', 'Careers page', c.careers_url ? hostOf(c.careers_url) : null, !!c.careers_url],
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <Section title="About" hint="Values with a green ✓ were entered by you or stated by a cited source. Everything else is unverified or inferred.">
          <Card className="divide-y divide-line">
            {FIELDS.map(([k, label]) => (
              <div key={k} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span><Prov prov={prov} field={k} has={!!c[k]} /></div>
                <p className={c[k] ? 'mt-0.5 text-[13px] leading-relaxed' : 'mt-0.5 text-xs text-faint'}>{c[k] || 'Not recorded. “Enrich from website” can fill this from the company’s own site.'}</p>
              </div>
            ))}
          </Card>
        </Section>
        <Section title="Notes" hint="Private to you.">
          <label className="sr-only" htmlFor="company-notes">Notes</label>
          <Textarea id="company-notes" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={10000} placeholder="Why this company, who you know there, what to say…" />
          <div className="flex justify-end gap-2">{dirty && <Button size="sm" onClick={() => setNotes(c.notes ?? '')}>Discard</Button>}<Button size="sm" variant="primary" disabled={!dirty} loading={save.pending} onClick={() => save.run(async () => { const r = await api<Row>(`/companies/${c.id}`, { method: 'PATCH', body: { notes: notes.trim() || null } }); onSaved(r); toast('Notes saved', 'success'); })}>Save notes</Button></div>
        </Section>
      </div>
      <div className="space-y-5">
        <Section title="Facts">
          <Card className="divide-y divide-line">
            {facts.map(([k, label, val, has]) => (
              <div key={k} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"><span className="text-muted">{label}</span><span className="flex items-center gap-2">{has ? <span className="font-medium text-fg">{val}</span> : <span className="text-faint">unknown</span>}<Prov prov={prov} field={k} has={has} /></span></div>
            ))}
            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs"><span className="text-muted">Last monitored</span><span>{c.last_monitored_at ? relTime(c.last_monitored_at) : 'never'}</span></div>
          </Card>
        </Section>
        <Section title="Categories" hint="Assigned by you, the classifier or AI; hover a badge to see which.">
          {cats.length ? <div className="flex flex-wrap gap-1.5">{cats.map((k) => <Badge key={k.id} tone="accent" title={`Assigned by ${k.origin === 'manual' ? 'you' : k.origin === 'ai' ? 'AI (unverified)' : 'the keyword classifier'}`}>{k.name}{k.origin !== 'manual' ? ' · auto' : ''}</Badge>)}</div> : <p className="text-xs text-muted">No category yet.</p>}
        </Section>
        <Section title="Lists">
          {mine.length ? <div className="flex flex-wrap gap-1.5">{mine.map((l) => <Link key={l.id} href={`/companies?list=${l.id}`}><Badge>{l.name}</Badge></Link>)}</div> : <p className="text-xs text-muted">Not on any list.</p>}
        </Section>
      </div>
    </div>
  );
}

// ───────────────────────── opportunities & jobs ─────────────────────────

function OppsJobs({ c, onOpen, onChanged }: { c: Row; onOpen: (id: string) => void; onChanged: () => void }) {
  const opps: Row[] = c.opportunities ?? []; const jobs: Row[] = c.jobs ?? [];
  const setStatus = async (o: Opportunity, status: string) => { try { await api(`/opportunities/${o.id}`, { method: 'PATCH', body: { status } }); toast(status === 'dismissed' ? 'Dismissed' : `Marked ${status}`, 'success'); onChanged(); } catch (e) { toast(errText(e), 'error'); } };
  return (
    <div className="space-y-6">
      <Section title="Opportunities" hint="Open roles and proactive approaches for this company. Proactive ones are not job listings; their evidence level is shown.">
        {opps.length === 0 ? <EmptyState title="No opportunities yet" body="They appear when this company has a relevant open role or enough evidence of a hiring need. Nothing is invented to fill this list." />
          : <div className="space-y-2">{opps.map((o) => <OpportunityCard key={o.id} compact opp={{ ...o, company_id: c.id, company_name: c.name, company_stage: c.stage, hq_city: c.hq_city, industries: (c.categories ?? []).map((k: Row) => k.name) } as Opportunity} onOpen={(x) => onOpen(x.id)} onStatus={setStatus} />)}</div>}
      </Section>
      <Section title="Jobs" hint="Listings found on this company's sources. Scores show how well each role matches you.">
        {jobs.length === 0 ? <EmptyState title="No jobs found" body="No listing has been collected. Check the Sources tab to see what is being monitored and whether it is working." />
          : <Card className="divide-y divide-line">{jobs.map((j) => (
            <div key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <ScoreBadge score={j.score} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><ExtLink href={j.url} className="text-[13px] font-medium">{j.title}</ExtLink>{j.excluded && <Badge tone="bad" title="Filtered out by your exclusion rules; it does not generate an opportunity.">excluded</Badge>}{j.status !== 'open' && <Badge>{j.status}</Badge>}{j.user_status !== 'new' && <Badge tone="accent">{humanize(j.user_status)}</Badge>}</div>
                <div className="text-xs text-muted">{[j.location_raw, j.seniority && j.seniority !== 'unknown' ? `${humanize(j.seniority)} level` : null, j.posted_at ? `posted ${relTime(j.posted_at)}` : null].filter(Boolean).join(' · ') || 'No details'}</div>
              </div>
              <span className="text-[11px] text-faint">{hostOf(j.url)}</span>
            </div>))}</Card>}
      </Section>
    </div>
  );
}

// ───────────────────────── signals & activity ─────────────────────────

function SignalsActivity({ c }: { c: Row }) {
  const signals: Row[] = c.signals ?? []; const acts: Row[] = c.activities ?? [];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Section title="Signals" hint="What was detected, how sure we are, and the original source.">
        {signals.length === 0 ? <EmptyState title="No signals" body="No hiring, growth or risk signal has been detected for this company yet." /> : <div className="space-y-2">{signals.map((s) => <SignalCard key={s.id} signal={s} />)}</div>}
      </Section>
      <Section title="Activity" hint="News, posts and pages collected for this company. Summaries are automatic; open the original to confirm.">
        {acts.length === 0 ? <EmptyState title="No activity" body="Nothing has been collected for this company yet." /> : (
          <Card className="divide-y divide-line">{acts.map((a) => (
            <div key={a.id} className="space-y-1 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2"><Badge>{humanize(a.category)}</Badge>{a.relevance_score != null && <span className="text-[11px] text-muted tabular">relevance {a.relevance_score}</span>}<span className="ml-auto text-[11px] text-muted" title={a.published_at ?? ''}>{relTime(a.published_at)}</span></div>
              <ExtLink href={a.url} className="text-[13px] font-medium">{a.title || hostOf(a.url) || 'Untitled'}</ExtLink>
              {a.ai_summary && <p className="text-xs text-muted"><span className="font-medium text-fg/80">AI summary:</span> {a.ai_summary}</p>}
              <div className="text-[11px] text-faint">{humanize(a.source_key)} · {hostOf(a.url)}</div>
            </div>))}</Card>
        )}
      </Section>
    </div>
  );
}

// ───────────────────────── funding ─────────────────────────

function Funding({ c, onChanged }: { c: Row; onChanged: () => void }) {
  const rounds: Row[] = c.funding ?? [];
  const empty = { round: 'seed', amount_text: '', amount_usd: '', announced_on: '', investors: '', lead_investor: '', source_url: '' };
  const [f, setF] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const add = useAction();
  const set = (k: keyof typeof empty, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    const usd = f.amount_usd.trim() ? Number(f.amount_usd) : undefined;
    if (usd !== undefined && (!Number.isFinite(usd) || usd < 0)) { setError('Amount (USD) must be a positive number, or leave it empty.'); return; }
    if (f.source_url.trim() && !safeHref(f.source_url.trim())) { setError('Source URL must start with http:// or https://'); return; }
    const body: Record<string, unknown> = { round: f.round };
    if (usd !== undefined) body.amount_usd = usd;
    if (f.amount_text.trim()) body.amount_text = f.amount_text.trim();
    if (f.announced_on) body.announced_on = f.announced_on;
    const inv = f.investors.split(',').map((s) => s.trim()).filter(Boolean); if (inv.length) body.investors = inv;
    if (f.lead_investor.trim()) body.lead_investor = f.lead_investor.trim();
    if (f.source_url.trim()) body.source_url = f.source_url.trim();
    const r = await add.run(() => api(`/companies/${c.id}/funding`, { method: 'POST', body }));
    if (r) { toast(f.source_url.trim() ? 'Round added and marked verified (source given)' : 'Round added, unverified (no source)', 'success'); setF(empty); onChanged(); }
  };
  return (
    <div className="space-y-6">
      <Section title="Funding rounds" hint="A round is verified only when a cited source states it.">
        {rounds.length === 0 ? <EmptyState title="No funding recorded" body="Nothing is assumed. Rounds appear when funding news is collected, or when you add one below." /> : (
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full min-w-[640px] text-[13px]"><caption className="sr-only">Funding rounds</caption>
              <thead className="border-b border-line bg-surface-2/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th scope="col" className="px-3 py-2">Round</th><th scope="col" className="px-3 py-2">Amount</th><th scope="col" className="px-3 py-2">Investors</th><th scope="col" className="px-3 py-2">Announced</th><th scope="col" className="px-3 py-2">Source</th><th scope="col" className="px-3 py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-line">{rounds.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium">{ROUND_LABEL[r.round] ?? r.round}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.amount_text || money(r.amount_usd) || <span className="text-faint">not reported</span>}</td>
                  <td className="px-3 py-2 text-muted">{r.investors?.length ? r.investors.join(', ') : '—'}{r.lead_investor && <div className="text-[11px] text-faint">lead: {r.lead_investor}</div>}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted">{fmtDate(r.announced_on)}</td>
                  <td className="px-3 py-2 text-xs">{safeHref(r.source_url) ? <ExtLink href={r.source_url} /> : <span className="text-faint">none</span>}</td>
                  <td className="px-3 py-2">{r.verified ? <Badge tone="good">✓ verified</Badge> : <Badge tone="warn">unverified</Badge>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title="Add a round" hint="Marked verified only if you enter a source URL.">
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-line bg-surface p-3" noValidate>
          {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Round"><Select value={f.round} onChange={(e) => set('round', e.target.value)}>{Object.entries(ROUND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Amount as reported" hint="e.g. Rs 40 crore"><Input value={f.amount_text} onChange={(e) => set('amount_text', e.target.value)} /></Field>
            <Field label="Amount in USD" hint="Optional, number only"><Input value={f.amount_usd} onChange={(e) => set('amount_usd', e.target.value)} inputMode="decimal" /></Field>
            <Field label="Announced on"><Input type="date" value={f.announced_on} onChange={(e) => set('announced_on', e.target.value)} /></Field>
            <Field label="Investors" hint="Comma separated"><Input value={f.investors} onChange={(e) => set('investors', e.target.value)} /></Field>
            <Field label="Lead investor"><Input value={f.lead_investor} onChange={(e) => set('lead_investor', e.target.value)} /></Field>
            <Field label="Source URL" className="sm:col-span-2 lg:col-span-3" hint="Link to the announcement or article. Without it the round stays unverified."><Input value={f.source_url} onChange={(e) => set('source_url', e.target.value)} placeholder="https://…" inputMode="url" /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" variant="primary" loading={add.pending}>Add round</Button></div>
        </form>
      </Section>
    </div>
  );
}

// ───────────────────────── people ─────────────────────────

const PROVENANCE: Record<string, { tone: 'good' | 'info' | 'warn'; label: string; hint: string }> = {
  manual: { tone: 'good', label: 'Added by you', hint: 'You entered this contact.' },
  extracted: { tone: 'info', label: 'Extracted from a source', hint: 'Found in collected content; check the source link.' },
  ai_inferred: { tone: 'warn', label: 'AI-inferred · unverified', hint: 'Suggested by an AI model; confirm before using.' },
};
const ROLES = ['founder', 'ceo', 'coo', 'head_gtm', 'head_growth', 'head_marketing', 'chief_of_staff', 'commercial_lead', 'bu_lead', 'hiring_manager', 'recruiter', 'other'];

function People({ c, onChanged }: { c: Row; onChanged: () => void }) {
  const contacts: Row[] = c.contacts ?? [];
  const empty = { name: '', title: '', role_category: '', profile_url: '', source_url: '', why_relevant: '' };
  const [f, setF] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const add = useAction();
  const set = (k: keyof typeof empty, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    if (!f.name.trim()) { setError('Name is required.'); return; }
    for (const k of ['profile_url', 'source_url'] as const) if (f[k].trim() && !safeHref(f[k].trim())) { setError('URLs must start with http:// or https://'); return; }
    const body: Record<string, unknown> = { company_id: c.id, name: f.name.trim() };
    for (const k of ['title', 'profile_url', 'source_url', 'why_relevant'] as const) if (f[k].trim()) body[k] = f[k].trim();
    if (f.role_category) body.role_category = f.role_category;
    const r = await add.run(() => api('/contacts', { method: 'POST', body }));
    if (r) { toast(`${f.name.trim()} saved`, 'success'); setF(empty); onChanged(); }
  };
  const remove = async (p: Row) => {
    if (!window.confirm(`Remove ${p.name} from your contacts?`)) return;
    try { await api(`/contacts/${p.id}`, { method: 'DELETE' }); toast('Contact removed', 'success'); onChanged(); } catch (e) { toast(errText(e), 'error'); }
  };
  return (
    <div className="space-y-6">
      <Section title="People" hint="Only people you added or that a source named. Nothing is guessed about who works here.">
        {contacts.length === 0 ? <EmptyState title="No contacts for this company" body="Add the founder, GTM lead or hiring manager once you know who they are." /> : (
          <Card className="divide-y divide-line">{contacts.map((p) => {
            const pv = PROVENANCE[p.provenance] ?? PROVENANCE.manual;
            return (
              <div key={p.id} className="space-y-1 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium">{p.name}</span>{p.title && <span className="text-xs text-muted">{p.title}</span>}
                  <Badge>{humanize(p.role_category)}</Badge>{p.is_leadership && <Badge tone="accent">leadership</Badge>}<Badge tone={pv.tone} title={pv.hint}>{pv.label}</Badge>
                  {p.provenance !== 'manual' && p.confidence != null && <span className="text-[11px] text-muted">confidence {pct(p.confidence)}</span>}
                  <Button size="sm" variant="ghost" className="ml-auto" aria-label={`Remove ${p.name}`} onClick={() => remove(p)}><Trash2 className="size-3.5" /></Button>
                </div>
                {p.why_relevant && <p className="text-xs text-muted">{p.why_relevant}</p>}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                  {p.relationship_status !== 'none' && <span>relationship: {humanize(p.relationship_status)}</span>}<span>outreach: {humanize(p.outreach_status)}</span>
                  {p.profile_url && <ExtLink href={p.profile_url}>Profile</ExtLink>}{p.source_url && <ExtLink href={p.source_url}>Source: {hostOf(p.source_url)}</ExtLink>}
                </div>
              </div>);
          })}</Card>
        )}
      </Section>
      <Section title="Add a contact">
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-line bg-surface p-3" noValidate>
          {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Name *"><Input value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} /></Field>
            <Field label="Title"><Input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Head of Growth" /></Field>
            <Field label="Role" hint="Leave on automatic to infer it from the title"><Select value={f.role_category} onChange={(e) => set('role_category', e.target.value)}><option value="">Automatic</option>{ROLES.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</Select></Field>
            <Field label="Profile URL"><Input value={f.profile_url} onChange={(e) => set('profile_url', e.target.value)} placeholder="https://linkedin.com/in/…" inputMode="url" /></Field>
            <Field label="Source URL" hint="Where you found them (optional)"><Input value={f.source_url} onChange={(e) => set('source_url', e.target.value)} inputMode="url" /></Field>
            <Field label="Why relevant"><Input value={f.why_relevant} onChange={(e) => set('why_relevant', e.target.value)} maxLength={1000} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" variant="primary" loading={add.pending}>Add contact</Button></div>
        </form>
      </Section>
    </div>
  );
}

// ───────────────────────── sources ─────────────────────────

const SOURCE_HELP: Record<string, { label: string; help: string; placeholder: string }> = {
  greenhouse: { label: 'Greenhouse', help: 'Greenhouse board slug, e.g. acme from boards.greenhouse.io/acme', placeholder: 'acme' },
  lever: { label: 'Lever', help: 'Lever company slug, e.g. acme from jobs.lever.co/acme', placeholder: 'acme' },
  ashby: { label: 'Ashby', help: 'Ashby job board name, e.g. acme from jobs.ashbyhq.com/acme', placeholder: 'acme' },
  workable: { label: 'Workable', help: 'Workable account subdomain, e.g. acme from apply.workable.com/acme', placeholder: 'acme' },
  smartrecruiters: { label: 'SmartRecruiters', help: 'SmartRecruiters company identifier, e.g. Acme from jobs.smartrecruiters.com/Acme', placeholder: 'Acme' },
  careers_page: { label: 'Careers page', help: 'Full URL of the company careers page, e.g. https://acme.com/careers', placeholder: 'https://acme.com/careers' },
  website_feed: { label: 'Website / blog feed', help: 'Full URL of a blog, press page or RSS/Atom feed to watch for news', placeholder: 'https://acme.com/blog' },
};

function Sources({ c, onChanged }: { c: Row; onChanged: () => void }) {
  const sources: Row[] = c.sources ?? [];
  const [key, setKey] = useState('greenhouse');
  const [ident, setIdent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const add = useAction();
  const info = SOURCE_HELP[key];
  const isUrl = key === 'careers_page' || key === 'website_feed';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    const v = ident.trim();
    if (!v) { setError('Enter an identifier.'); return; }
    if (isUrl && !safeHref(v)) { setError('This source needs a full URL starting with http:// or https://'); return; }
    const r = await add.run(() => api(`/companies/${c.id}/sources`, { method: 'POST', body: { source_key: key, identifier: v, ...(isUrl ? { url: v } : {}) } }));
    if (r) { toast('Source added. It is collected on the next scheduled run.', 'success'); setIdent(''); onChanged(); }
  };
  const toggle = async (s: Row, enabled: boolean) => { setBusy(s.id); try { await api(`/company-sources/${s.id}`, { method: 'PATCH', body: { enabled } }); onChanged(); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); } };
  const remove = async (s: Row) => { if (!window.confirm(`Stop monitoring ${s.source_key}: ${s.identifier}?`)) return; setBusy(s.id); try { await api(`/company-sources/${s.id}`, { method: 'DELETE' }); toast('Source removed', 'success'); onChanged(); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); } };
  return (
    <div className="space-y-6">
      <Section title="Monitored sources" hint="Where jobs and news for this company are collected from. A website or careers URL on the company is added automatically; you can turn any of them off.">
        {sources.length === 0 ? <EmptyState title="No sources" body="Without a source nothing is collected for this company. Add its job board below, or give the company a website or careers URL." /> : (
          <Card className="divide-y divide-line">{sources.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
              <Switch checked={s.enabled} disabled={busy === s.id} onChange={(v) => toggle(s, v)} label={`${s.enabled ? 'Disable' : 'Enable'} ${s.source_key} ${s.identifier}`} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium">{SOURCE_HELP[s.source_key]?.label ?? humanize(s.source_key)}</span><span className="truncate font-mono text-xs text-muted">{s.identifier}</span><Badge title={s.origin === 'autodetected' ? 'Detected automatically from the company website or careers URL' : undefined}>{s.origin}</Badge>{!s.enabled && <Badge tone="warn">paused</Badge>}</div>
                <div className="mt-0.5 text-xs text-muted">{s.last_checked_at ? <>Checked {relTime(s.last_checked_at)}{s.last_status ? ` · ${s.last_status}` : ''}</> : 'Not checked yet'}</div>
                {s.last_error && <div className="mt-0.5 break-words text-xs text-bad">Last error: {s.last_error}</div>}
              </div>
              {s.url && <ExtLink href={s.url} className="text-[11px]" />}
              <Button size="sm" variant="ghost" aria-label={`Delete source ${s.source_key} ${s.identifier}`} disabled={busy === s.id} onClick={() => remove(s)}><Trash2 className="size-3.5" /></Button>
            </div>))}</Card>
        )}
      </Section>
      <Section title="Add a source">
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-line bg-surface p-3" noValidate>
          {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
          <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <Field label="Source type"><Select value={key} onChange={(e) => { setKey(e.target.value); setError(null); }}>{Object.entries(SOURCE_HELP).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
            <Field label={isUrl ? 'URL' : 'Identifier'} hint={info.help}><Input value={ident} onChange={(e) => setIdent(e.target.value)} placeholder={info.placeholder} autoComplete="off" spellCheck={false} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" variant="primary" loading={add.pending}>Add source</Button></div>
        </form>
      </Section>
    </div>
  );
}
