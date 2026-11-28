'use client';
import { Building2, LayoutGrid, Plus, Rows3, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Field, Input, Modal } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { FilterBar, type FilterDef } from '@/components/common/FilterBar';
import { CompanyCard, errText } from '@/components/company/CompanyCard';
import { CompanyTable } from '@/components/company/CompanyTable';
import { CompanyForm } from '@/components/company/CompanyForm';
import { CsvImportModal } from '@/components/company/CsvImportModal';
import { STAGE_LABEL } from '@/lib/client/format';
import { api, qs } from '@/lib/client/api';
import { toast, useApi, useUrlState } from '@/lib/client/hooks';
import type { Page, Row } from '@/lib/client/types';

const PAGE = 50;
const VIEW_KEY = 'gtm-radar:companies-view';
const KEYS = ['q', 'tracking', 'stage', 'category', 'list', 'city', 'minFit', 'sort'] as const;

export default function CompaniesPage() {
  const u = useUrlState();
  const [view, setViewState] = useState<'table' | 'cards'>('table');
  const [limit, setLimit] = useState(PAGE);
  const [listModal, setListModal] = useState(false);

  // Remembered view (localStorage can be unavailable or throw; the page works without it).
  useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'table' || v === 'cards') setViewState(v); } catch { /* ignore */ } }, []);
  const setView = (v: 'table' | 'cards') => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };

  const values = Object.fromEntries(KEYS.map((k) => [k, u.get(k)])) as Record<(typeof KEYS)[number], string>;
  const path = `/companies${qs({ q: values.q, tracking: values.tracking, stage: values.stage, category: values.category, list: values.list, city: values.city, minFit: values.minFit, sort: values.sort, limit })}`;
  const companies = useApi<Page>(path);
  const categories = useApi<Row[]>('/categories');
  const lists = useApi<Row[]>('/lists');

  const showNew = u.get('new') === '1';
  const showImport = u.get('import') === '1';
  const closeModals = () => u.set({ new: '', import: '' });
  const reloadAll = async () => { await Promise.all([companies.reload(), lists.reload(), categories.reload()]); };
  const onFilter = (patch: Record<string, string>) => { setLimit(PAGE); u.set(patch); };

  const filters: FilterDef[] = [
    { type: 'search', key: 'q', placeholder: 'Search companies' },
    { type: 'select', key: 'tracking', label: 'Active companies', options: [{ value: 'priority', label: 'Priority' }, { value: 'tracking', label: 'Tracking' }, { value: 'watchlist', label: 'Watchlist' }, { value: 'archived', label: 'Archived' }] },
    { type: 'select', key: 'stage', label: 'Any stage', options: Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label })) },
    { type: 'select', key: 'category', label: 'Any category', options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
    { type: 'select', key: 'list', label: 'Any list', options: (lists.data ?? []).map((l) => ({ value: l.id, label: l.name })) },
    { type: 'search', key: 'city', placeholder: 'City' },
    { type: 'select', key: 'minFit', label: 'Any fit', options: [50, 60, 70, 80].map((n) => ({ value: String(n), label: `Fit ≥ ${n}` })) },
    { type: 'select', key: 'sort', label: 'Sort: best fit', options: [{ value: 'name', label: 'Sort: name' }, { value: 'activity', label: 'Sort: recent activity' }, { value: 'created', label: 'Sort: recently added' }] },
  ];
  const filtered = KEYS.some((k) => values[k]);
  const d = companies.data;
  const rows = d?.rows ?? [];
  const listRows = lists.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-lg font-semibold tracking-tight">Companies</h1><p className="text-xs text-muted">{d ? `${d.total} ${filtered ? 'matching ' : ''}compan${d.total === 1 ? 'y' : 'ies'}` : 'Loading…'} · companies awaiting review are in <Link href="/discover" className="text-accent hover:underline">Discover</Link></p></div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-line-strong" role="group" aria-label="View">
            <Button size="sm" variant={view === 'table' ? 'primary' : 'ghost'} aria-pressed={view === 'table'} aria-label="Table view" onClick={() => setView('table')} className="rounded-r-none"><Rows3 className="size-3.5" />Table</Button>
            <Button size="sm" variant={view === 'cards' ? 'primary' : 'ghost'} aria-pressed={view === 'cards'} aria-label="Card view" onClick={() => setView('cards')} className="rounded-l-none"><LayoutGrid className="size-3.5" />Cards</Button>
          </div>
          <Button size="sm" onClick={() => setListModal(true)}>New list</Button>
          <Button size="sm" onClick={() => u.set({ import: '1', new: '' })}><Upload className="size-3.5" />Import CSV</Button>
          <Button size="sm" variant="primary" onClick={() => u.set({ new: '1', import: '' })}><Plus className="size-3.5" />Add company</Button>
        </div>
      </div>

      <FilterBar filters={filters} values={values} onChange={onFilter} />
      {(categories.error || lists.error) && <p className="text-xs text-warn">Could not load {categories.error ? 'categories' : 'lists'}: {categories.error ?? lists.error}. Those filters may be empty.</p>}

      {companies.loading && !d ? <LoadingState rows={6} />
        : companies.error && !d ? <ErrorState error={companies.error} onRetry={companies.reload} />
        : !d ? null
        : rows.length === 0 ? (
          filtered
            ? <EmptyState title="No companies match these filters" body="Try removing a filter. Archived companies only show when you pick the Archived status." action={<Button onClick={() => onFilter(Object.fromEntries(KEYS.map((k) => [k, ''])))}>Clear all filters</Button>} />
            : <EmptyState title="No companies yet" icon={<Building2 className="size-6" />} body="Add the companies you want to track, import them from a CSV, or review suggestions in Discover. Everything here comes from what you add or approve."
                action={<><Button variant="primary" onClick={() => u.set({ new: '1' })}><Plus className="size-3.5" />Add a company</Button><Button onClick={() => u.set({ import: '1' })}><Upload className="size-3.5" />Import CSV</Button><Link href="/discover"><Button>Open Discover</Button></Link></>} />
        ) : (
          <>
            {companies.error && <ErrorState error={companies.error} onRetry={companies.reload} />}
            {view === 'table'
              ? <CompanyTable companies={rows} lists={listRows} onChanged={reloadAll} />
              : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{rows.map((c) => <CompanyCard key={c.id} company={c} lists={listRows} onChanged={reloadAll} />)}</div>}
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Showing {rows.length} of {d.total}</span>
              {rows.length < d.total && (limit < 200
                ? <Button size="sm" loading={companies.loading} onClick={() => setLimit((l) => Math.min(200, l + PAGE))}>Show more</Button>
                : <span>Showing the first 200. Narrow the filters to see the rest.</span>)}
            </div>
          </>
        )}

      {showNew && <CompanyForm open onClose={closeModals} categories={categories.data ?? []} lists={listRows} onSaved={reloadAll} />}
      {showImport && <CsvImportModal open onClose={closeModals} onImported={reloadAll} />}
      {listModal && <NewListModal onClose={() => setListModal(false)} onCreated={() => lists.reload()} />}
    </div>
  );
}

function NewListModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Give the list a name.'); return; }
    setBusy(true); setError(null);
    try { await api('/lists', { method: 'POST', body: { name: name.trim() } }); toast(`List “${name.trim()}” created`, 'success'); onCreated(); onClose(); }
    catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="New list" width="max-w-sm">
      <form onSubmit={submit} className="space-y-3" noValidate>
        {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
        <Field label="List name" hint="e.g. Dream list, Series A SaaS. Add companies to it with the list button on any row."><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={100} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Create list</Button></div>
      </form>
    </Modal>
  );
}
