'use client';
import { Plus, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { FilterBar, type FilterDef } from '@/components/common/FilterBar';
import { ContactCard, OUTREACH_STATUSES, ROLE_CATEGORIES, roleLabel } from '@/components/people/ContactCard';
import { ContactForm } from '@/components/people/ContactForm';
import { api, qs } from '@/lib/client/api';
import { toast, useApi, useUrlState } from '@/lib/client/hooks';
import { humanize } from '@/lib/client/format';
import type { Page, Row } from '@/lib/client/types';

const PAGE_SIZE = 60;
const FILTER_KEYS = ['q', 'company', 'role', 'outreach', 'leadership'];

export default function PeoplePage() {
  const url = useUrlState();
  const values = Object.fromEntries(FILTER_KEYS.map((k) => [k, url.get(k)]));
  const openId = url.get('open');
  const query = qs({ q: values.q, company: values.company, role: values.role, outreach: values.outreach, leadership: values.leadership === 'true' ? 'true' : undefined });
  const path = `/contacts${query}${query ? '&' : '?'}limit=${PAGE_SIZE}`;

  const first = useApi<Page>(path);
  const companies = useApi<Page>('/companies?limit=200');
  const [more, setMore] = useState<Row[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [patches, setPatches] = useState<Record<string, Row>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);

  useEffect(() => { setMore([]); setPatches({}); setRemoved(new Set()); }, [path]);

  const rows = useMemo(() => [...(first.data?.rows ?? []), ...more].filter((r) => !removed.has(r.id)).map((r) => (patches[r.id] ? { ...r, ...patches[r.id] } : r)), [first.data, more, patches, removed]);
  const loaded = (first.data?.rows.length ?? 0) + more.length;
  const total = Math.max(0, (first.data?.total ?? 0) - removed.size);
  const hasMore = !!first.data && loaded < first.data.total;

  useEffect(() => { if (openId && first.data) document.getElementById(`contact-${openId}`)?.scrollIntoView({ block: 'center' }); }, [openId, first.data]);

  const loadMore = async () => {
    setLoadingMore(true);
    const at = path;
    try {
      const r = await api<Page>(`${at}&offset=${loaded}`);
      setMore((m) => (at === path ? [...m, ...r.rows] : m));
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not load more', 'error'); } finally { setLoadingMore(false); }
  };

  const onPatch = async (c: Row, patch: Record<string, unknown>) => {
    try {
      const r = await api<Row>(`/contacts/${c.id}`, { method: 'PATCH', body: patch });
      setPatches((p) => ({ ...p, [c.id]: { ...p[c.id], ...r } }));
      return true;
    } catch (e) { toast(e instanceof Error ? e.message : 'Failed to update', 'error'); return false; }
  };
  const onDelete = async (c: Row) => {
    try {
      await api(`/contacts/${c.id}`, { method: 'DELETE' });
      setRemoved((s) => new Set(s).add(c.id));
      toast(`Deleted ${c.name}`, 'success');
    } catch (e) { toast(e instanceof Error ? e.message : 'Failed to delete', 'error'); }
  };

  const companyRows: Row[] = companies.data?.rows ?? [];
  const filters: FilterDef[] = [
    { type: 'search', key: 'q', placeholder: 'Search name, title, notes' },
    { type: 'select', key: 'company', label: 'Company', options: companyRows.map((c) => ({ value: c.id, label: c.name })) },
    { type: 'select', key: 'role', label: 'Role category', options: ROLE_CATEGORIES.map((r) => ({ value: r, label: roleLabel(r) })) },
    { type: 'select', key: 'outreach', label: 'Outreach status', options: OUTREACH_STATUSES.map((s) => ({ value: s, label: humanize(s) })) },
    { type: 'toggle', key: 'leadership', label: 'Leadership only' },
  ];
  const filtering = FILTER_KEYS.some((k) => values[k]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">People</h1>
          <p className="text-xs text-muted">Founders, leaders and hiring managers at companies you track.</p>
        </div>
        <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-3.5" />Add contact</Button>
      </div>
      <p className="rounded-md bg-info-soft px-3 py-2 text-xs leading-relaxed text-info">Contact details are never invented. People here are either names and titles found in sources the app collected (marked &quot;Found in a source&quot;, with the link) or people you entered yourself. Email addresses and phone numbers are not looked up.</p>

      <FilterBar filters={filters} values={values} onChange={(patch) => url.set(patch)} />

      {first.loading && !first.data && <LoadingState rows={5} />}
      {first.error && <ErrorState error={first.error} onRetry={first.reload} />}

      {first.data && (
        <div className={first.loading ? 'opacity-60 transition-opacity' : undefined} aria-busy={first.loading}>
          <p className="mb-2 text-xs text-muted" aria-live="polite">{rows.length === 0 ? 'No contacts' : `Showing ${rows.length} of ${total} contact${total === 1 ? '' : 's'}`}</p>
          {rows.length === 0 ? (
            filtering ? (
              <EmptyState title="No contacts match these filters" action={<Button onClick={() => url.set(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])))}>Clear filters</Button>} />
            ) : (
              <EmptyState title="No contacts yet" icon={<Users className="size-6" />}
                body="Contacts appear when a collected source names someone with a leadership title (for example an appointment announcement or a founder post you capture), or when you add someone yourself."
                action={<Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-3.5" />Add contact</Button>} />
            )
          ) : (
            <div className="space-y-2.5">{rows.map((c) => <ContactCard key={c.id} contact={c} onPatch={onPatch} onDelete={onDelete} highlight={c.id === openId} />)}</div>
          )}
          {hasMore && <div className="mt-3 flex justify-center"><Button loading={loadingMore} onClick={loadMore}>Load more ({first.data.total - loaded} remaining)</Button></div>}
        </div>
      )}

      <ContactForm open={adding} onClose={() => setAdding(false)} companies={companyRows} defaultCompanyId={values.company || undefined} onSaved={() => { setMore([]); setPatches({}); setRemoved(new Set()); void first.reload(); }} />
    </div>
  );
}
