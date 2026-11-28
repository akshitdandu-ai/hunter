'use client';
import { ClipboardPaste, Newspaper } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Button, Input } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { FilterBar, type FilterDef } from '@/components/common/FilterBar';
import { ActivityCard } from '@/components/activity/ActivityCard';
import { CaptureModal } from '@/components/activity/CaptureModal';
import { api, qs } from '@/lib/client/api';
import { toast, useApi, useUrlState } from '@/lib/client/hooks';
import { SIGNAL_LABEL, humanize } from '@/lib/client/format';
import type { Page, Row } from '@/lib/client/types';

const PAGE_SIZE = 40;
const CATEGORIES = ['funding', 'hiring', 'product_launch', 'expansion', 'customer_win', 'partnership', 'leadership_change', 'acquisition', 'layoff', 'news', 'other'];
const SOURCE_TYPES = ['news', 'blog', 'press_release', 'linkedin_post', 'linkedin_article', 'founder_post', 'job_posting', 'funding', 'website', 'manual', 'other'];
const FILTER_KEYS = ['q', 'category', 'signal', 'sourceType', 'source', 'industry', 'minRelevance', 'reviewed', 'saved', 'sort', 'noise', 'from', 'to'];

export default function ActivityPage() {
  const url = useUrlState();
  const values = Object.fromEntries(FILTER_KEYS.map((k) => [k, url.get(k)]));
  const query = qs({
    q: values.q, category: values.category, signal: values.signal, sourceType: values.sourceType, source: values.source, industry: values.industry, minRelevance: values.minRelevance,
    reviewed: values.reviewed, saved: values.saved === 'true' ? 'true' : undefined, sort: values.sort, noise: values.noise === 'true' ? 'true' : undefined,
    from: values.from ? `${values.from}T00:00:00` : undefined, to: values.to ? `${values.to}T23:59:59` : undefined,
  });
  const path = `/activities${query}${query ? '&' : '?'}limit=${PAGE_SIZE}`;

  const first = useApi<Page>(path);
  const cats = useApi<Row[]>('/categories');
  const sources = useApi<Row[]>('/sources');

  const [more, setMore] = useState<Row[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [patches, setPatches] = useState<Record<string, Row>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [capture, setCapture] = useState(false);

  useEffect(() => { setMore([]); setPatches({}); }, [path]);
  useEffect(() => { if (url.get('capture') === '1') setCapture(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const rows = useMemo(() => [...(first.data?.rows ?? []), ...more].map((r) => (patches[r.id] ? { ...r, ...patches[r.id] } : r)), [first.data, more, patches]);
  const loaded = (first.data?.rows.length ?? 0) + more.length;
  const hasMore = !!first.data && loaded < first.data.total;

  const loadMore = async () => {
    setLoadingMore(true);
    const at = path;
    try {
      const r = await api<Page>(`${at}&offset=${loaded}`);
      setMore((m) => (at === path ? [...m, ...r.rows] : m));
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not load more', 'error'); } finally { setLoadingMore(false); }
  };

  const onFlag = async (a: Row, flags: { reviewed?: boolean; saved?: boolean }) => {
    setBusyId(a.id);
    try {
      await api(`/activities/${a.id}`, { method: 'PATCH', body: flags });
      setPatches((p) => ({ ...p, [a.id]: { ...p[a.id], ...flags, ...(flags.reviewed !== undefined ? { is_new: !flags.reviewed } : {}) } }));
    } catch (e) { toast(e instanceof Error ? e.message : 'Failed to update', 'error'); } finally { setBusyId(null); }
  };

  const signalOptions = Object.entries(SIGNAL_LABEL).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const filters: FilterDef[] = [
    { type: 'search', key: 'q', placeholder: 'Search title, text, author' },
    { type: 'select', key: 'category', label: 'Category', options: CATEGORIES.map((c) => ({ value: c, label: humanize(c) })) },
    { type: 'select', key: 'signal', label: 'Signal type', options: signalOptions },
    { type: 'select', key: 'sourceType', label: 'Source type', options: SOURCE_TYPES.map((c) => ({ value: c, label: humanize(c) })) },
    { type: 'select', key: 'source', label: 'Source', options: (sources.data ?? []).filter((s) => s.group !== 'jobs' && !s.restriction).map((s) => ({ value: s.key, label: s.name })) },
    { type: 'select', key: 'industry', label: 'Industry', options: (cats.data ?? []).filter((c) => c.active !== false).map((c) => ({ value: c.slug ?? c.id, label: c.name })) },
    { type: 'select', key: 'minRelevance', label: 'Min relevance', options: [10, 25, 50, 70].map((n) => ({ value: String(n), label: `Relevance ≥ ${n}` })) },
    { type: 'select', key: 'reviewed', label: 'Reviewed: any', options: [{ value: 'false', label: 'Unreviewed only' }, { value: 'true', label: 'Reviewed only' }] },
    { type: 'select', key: 'sort', label: 'Sort: newest', options: [{ value: 'relevance', label: 'Sort: relevance' }] },
    { type: 'toggle', key: 'saved', label: 'Saved' },
    { type: 'toggle', key: 'noise', label: 'Include unrelated news' },
  ];
  const filtering = FILTER_KEYS.some((k) => values[k]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Activity</h1>
          <p className="text-xs text-muted">Everything collected about your companies — news, posts, announcements — in one feed. The same story from several sources is shown once, with every link kept.</p>
        </div>
        <Button variant="primary" onClick={() => setCapture(true)}><ClipboardPaste className="size-3.5" />Capture</Button>
      </div>

      <FilterBar filters={filters} values={values} onChange={(patch) => url.set(patch)}
        right={
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <label className="flex items-center gap-1">From<Input type="date" value={values.from} max={values.to || undefined} onChange={(e) => url.set({ from: e.target.value })} className="w-auto" aria-label="From date" /></label>
            <label className="flex items-center gap-1">To<Input type="date" value={values.to} min={values.from || undefined} onChange={(e) => url.set({ to: e.target.value })} className="w-auto" aria-label="To date" /></label>
            {(values.from || values.to) && <Button size="sm" variant="ghost" onClick={() => url.set({ from: '', to: '' })}>Clear dates</Button>}
          </div>
        } />
      {values.noise !== 'true' && !values.q && <p className="text-[11px] text-faint">Generic news that matches no company and carries no signal is hidden. Turn on &quot;Include unrelated news&quot; to see it.</p>}

      {first.loading && !first.data && <LoadingState rows={6} />}
      {first.error && <ErrorState error={first.error} onRetry={first.reload} />}

      {first.data && (
        <div className={first.loading ? 'opacity-60 transition-opacity' : undefined} aria-busy={first.loading}>
          <p className="mb-2 text-xs text-muted" aria-live="polite">{rows.length === 0 ? 'No items' : `Showing ${rows.length} of ${first.data.total} item${first.data.total === 1 ? '' : 's'}`}</p>
          {rows.length === 0 ? (
            filtering ? (
              <EmptyState title="Nothing matches these filters" body="Try widening the date range or clearing filters." action={<Button onClick={() => url.set(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])))}>Clear filters</Button>} />
            ) : (
              <EmptyState title="No activity collected yet" icon={<Newspaper className="size-6" />}
                body="The feed fills as sources run for the companies you track (news feeds, company sites) and as you capture posts yourself. Nothing is shown until something real has been collected."
                action={<><Button variant="primary" onClick={() => setCapture(true)}>Capture a post</Button><Link href="/settings?tab=sources"><Button>Manage sources</Button></Link><Link href="/companies?new=1"><Button>Add a company</Button></Link></>} />
            )
          ) : (
            <div className="space-y-2.5">{rows.map((a) => <ActivityCard key={a.id} activity={a} onFlag={onFlag} busy={busyId === a.id} />)}</div>
          )}
          {hasMore && <div className="mt-3 flex justify-center"><Button loading={loadingMore} onClick={loadMore}>Load more ({first.data.total - loaded} remaining)</Button></div>}
        </div>
      )}

      <CaptureModal open={capture} onClose={() => setCapture(false)} onCaptured={() => { setMore([]); setPatches({}); void first.reload(); }} />
    </div>
  );
}
