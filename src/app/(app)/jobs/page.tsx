'use client';
import { Building2, LayoutGrid, Rows3 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Tabs } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { FilterBar, type FilterDef } from '@/components/common/FilterBar';
import { JobCard } from '@/components/job/JobCard';
import { JobDrawer } from '@/components/job/JobDrawer';
import { JobTable } from '@/components/job/JobTable';
import { api, qs } from '@/lib/client/api';
import { toast, useApi, useUrlState } from '@/lib/client/hooks';
import { STAGE_LABEL, humanize } from '@/lib/client/format';
import type { Page, Row } from '@/lib/client/types';

const PAGE_SIZE = 50;
type View = 'all' | 'new' | 'saved' | 'applied' | 'contact' | 'rejected';
const VIEWS: { id: View; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'new', label: 'New' }, { id: 'saved', label: 'Saved' }, { id: 'applied', label: 'Applied' },
  { id: 'contact', label: 'Contact hiring manager' }, { id: 'rejected', label: 'Rejected' },
];
const SOURCES = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'careers_page', 'demo'];
const SOURCE_NAMES: Record<string, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', careers_page: 'Careers pages', demo: 'Demo data' };
const SENIORITY = ['executive', 'head', 'lead', 'manager', 'senior_ic', 'ic', 'junior', 'intern'];
const FILTER_KEYS = ['q', 'industry', 'location', 'seniority', 'stage', 'postedWithin', 'minScore', 'source', 'sort', 'filtered'];

/** Does a job with this user status belong in the given tab? Used to drop rows locally after a status change. */
const inView = (view: View, status: string) => {
  switch (view) {
    case 'new': return status === 'new';
    case 'saved': return status === 'saved';
    case 'applied': return status === 'applied';
    case 'contact': return status === 'contact_hiring_manager';
    case 'rejected': return status === 'rejected' || status === 'dismissed';
    default: return status !== 'rejected' && status !== 'dismissed';
  }
};

export default function JobsPage() {
  const url = useUrlState();
  const view = (VIEWS.find((v) => v.id === url.get('view'))?.id ?? 'all') as View;
  const values = Object.fromEntries(FILTER_KEYS.map((k) => [k, url.get(k)]));
  const query = qs({ view: view === 'all' ? undefined : view, q: values.q, industry: values.industry, location: values.location, seniority: values.seniority, stage: values.stage, postedWithin: values.postedWithin, minScore: values.minScore, source: values.source, sort: values.sort, filtered: values.filtered === 'true' ? 'true' : undefined });
  const path = `/jobs${query}${query ? '&' : '?'}limit=${PAGE_SIZE}`;

  const first = useApi<Page>(path);
  const cats = useApi<Row[]>('/categories');
  const settings = useApi<Row>('/settings');

  const [more, setMore] = useState<Row[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [patches, setPatches] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [layout, setLayout] = useState<'table' | 'cards'>('table');

  // A new filter set starts a new list.
  useEffect(() => { setMore([]); setPatches({}); }, [path]);
  useEffect(() => { try { const v = localStorage.getItem('jobs.layout'); if (v === 'table' || v === 'cards') setLayout(v); } catch { /* storage unavailable */ } }, []);
  const chooseLayout = (l: 'table' | 'cards') => { setLayout(l); try { localStorage.setItem('jobs.layout', l); } catch { /* ignore */ } };

  const all = useMemo(() => [...(first.data?.rows ?? []), ...more].map((r) => (patches[r.id] ? { ...r, user_status: patches[r.id] } : r)), [first.data, more, patches]);
  const rows = useMemo(() => all.filter((r) => inView(view, r.user_status)), [all, view]);
  const total = Math.max(0, (first.data?.total ?? 0) - (all.length - rows.length));
  const loadedRaw = (first.data?.rows.length ?? 0) + more.length;
  const hasMore = !!first.data && loadedRaw < first.data.total;

  const loadMore = async () => {
    setLoadingMore(true);
    const at = path;
    try {
      const sep = at.includes('?') ? '&' : '?';
      const r = await api<Page>(`${at}${sep}offset=${loadedRaw}`);
      setMore((m) => (at === path ? [...m, ...r.rows] : m));
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not load more', 'error'); } finally { setLoadingMore(false); }
  };

  const setStatus = useCallback(async (job: Row, status: string) => {
    setBusyId(job.id);
    try {
      await api(`/jobs/${job.id}`, { method: 'PATCH', body: { status } });
      setPatches((p) => ({ ...p, [job.id]: status }));
      toast(status === 'new' ? 'Moved back to new' : status === 'rejected' ? 'Rejected' : status === 'contact_hiring_manager' ? 'Marked: contact hiring manager' : `Marked ${status}`, 'success');
    } catch (e) { toast(e instanceof Error ? e.message : 'Failed to update', 'error'); } finally { setBusyId(null); }
  }, []);

  const geos: string[] = (settings.data?.targeting?.geographies ?? []).map((g: Row) => g.name);
  const filters: FilterDef[] = [
    { type: 'search', key: 'q', placeholder: 'Search title, company, description' },
    { type: 'select', key: 'industry', label: 'Industry', options: (cats.data ?? []).filter((c) => c.active !== false).map((c) => ({ value: c.slug ?? c.id, label: c.name })) },
    { type: 'select', key: 'location', label: 'Location', options: [{ value: 'Remote', label: 'Remote' }, ...geos.map((g) => ({ value: g, label: g }))] },
    { type: 'select', key: 'seniority', label: 'Seniority', options: SENIORITY.map((s) => ({ value: s, label: humanize(s) })) },
    { type: 'select', key: 'stage', label: 'Company stage', options: Object.entries(STAGE_LABEL).filter(([k]) => k !== 'unknown').map(([value, label]) => ({ value, label })) },
    { type: 'select', key: 'postedWithin', label: 'Posted: any time', options: [7, 14, 30].map((d) => ({ value: String(d), label: `Last ${d} days` })) },
    { type: 'select', key: 'minScore', label: 'Min score', options: [50, 60, 70, 80, 90].map((n) => ({ value: String(n), label: `Score ≥ ${n}` })) },
    { type: 'select', key: 'source', label: 'Source', options: SOURCES.map((s) => ({ value: s, label: SOURCE_NAMES[s] })) },
    { type: 'select', key: 'sort', label: 'Sort: best score', options: [{ value: 'posted', label: 'Sort: newest' }, { value: 'company', label: 'Sort: company' }] },
    { type: 'toggle', key: 'filtered', label: 'Show filtered-out (junior/excluded)' },
  ];
  const filtering = FILTER_KEYS.some((k) => values[k]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Jobs</h1>
          <p className="text-xs text-muted">Open roles from your tracked companies&apos; boards and careers pages. Duplicates across boards are merged; every link goes to the original posting.</p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Layout">
          <Button size="sm" variant={layout === 'table' ? 'primary' : 'secondary'} aria-pressed={layout === 'table'} onClick={() => chooseLayout('table')}><Rows3 className="size-3.5" />Table</Button>
          <Button size="sm" variant={layout === 'cards' ? 'primary' : 'secondary'} aria-pressed={layout === 'cards'} onClick={() => chooseLayout('cards')}><LayoutGrid className="size-3.5" />Cards</Button>
        </div>
      </div>

      <Tabs value={view} onChange={(v) => url.set({ view: v === 'all' ? '' : v })} tabs={VIEWS} />
      <FilterBar filters={filters} values={values} onChange={(patch) => url.set(patch)} />
      {values.filtered === 'true' && <p className="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">Showing roles that your rules filtered out (junior or execution-level titles, or otherwise excluded). Each shows the reason. They are never scored as opportunities.</p>}

      {first.loading && !first.data && <LoadingState rows={8} />}
      {first.error && !first.data && <ErrorState error={first.error} onRetry={first.reload} />}
      {first.error && first.data && <ErrorState error={first.error} onRetry={first.reload} />}

      {first.data && (
        <div className={first.loading ? 'opacity-60 transition-opacity' : undefined} aria-busy={first.loading}>
          <p className="mb-2 text-xs text-muted" aria-live="polite">{rows.length === 0 ? 'No jobs' : `Showing ${rows.length} of ${total} job${total === 1 ? '' : 's'}`}</p>
          {rows.length === 0 && !hasMore ? (
            filtering || view !== 'all' ? (
              <EmptyState title={view === 'all' ? 'No jobs match these filters' : `Nothing in "${VIEWS.find((v) => v.id === view)?.label}" yet`}
                body={<>{view === 'all' ? 'Try widening the filters.' : 'Use the buttons on a job to move it here.'} {values.filtered !== 'true' && 'Junior and execution-level roles are hidden by default; turn on "Show filtered-out" to see them.'}</>}
                action={filtering ? <Button onClick={() => url.set(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])))}>Clear filters</Button> : undefined} />
            ) : (
              <EmptyState title="No jobs collected yet" icon={<Building2 className="size-6" />}
                body="Jobs appear once you track companies that have a connected job board (Greenhouse, Lever, Ashby, Workable, SmartRecruiters or a careers page) and collection has run. Roles below your target level (junior or execution titles) are hidden by default."
                action={<><Link href="/companies?new=1"><Button variant="primary">Add a company</Button></Link><Link href="/settings?tab=sources"><Button>Manage sources</Button></Link></>} />
            )
          ) : layout === 'table' ? (
            <JobTable jobs={rows} onOpen={(j) => setOpen(j.id)} onStatus={setStatus} busyId={busyId} />
          ) : (
            <div className="grid gap-2.5 xl:grid-cols-2">{rows.map((j) => <JobCard key={j.id} job={j} onOpen={(x) => setOpen(x.id)} onStatus={setStatus} busyId={busyId} />)}</div>
          )}
          {hasMore && <div className="mt-3 flex justify-center"><Button loading={loadingMore} onClick={loadMore}>Load more ({Math.max(0, (first.data.total) - loadedRaw)} remaining)</Button></div>}
        </div>
      )}

      <JobDrawer id={open} onClose={() => setOpen(null)} onStatusChanged={(id, status) => setPatches((p) => ({ ...p, [id]: status }))} />
    </div>
  );
}
