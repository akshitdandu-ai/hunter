'use client';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Section, Select, Switch } from '@/components/ui/primitives';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { ChipListEditor } from './ChipListEditor';
import { api } from '@/lib/client/api';
import { toast, useAction, useApi } from '@/lib/client/hooks';
import type { Row } from '@/lib/client/types';

export function TaxonomySettings() {
  return (
    <div className="space-y-8">
      <Categories />
      <Lists />
    </div>
  );
}

// ───────────────────────── categories ─────────────────────────

function Categories() {
  const q = useApi<Row[]>('/categories');
  const [adding, setAdding] = useState(false);
  return (
    <Section title="Industry categories" hint="A company can belong to several categories. A primary category is a sector you target; secondary ones are adjacent. Keywords are matched against company descriptions to assign categories."
      action={<Button size="sm" onClick={() => setAdding(true)} disabled={adding}><Plus className="size-3" />Add category</Button>}>
      {adding && <CategoryForm onDone={async (changed) => { setAdding(false); if (changed) await q.reload(); }} />}
      {q.loading && !q.data && <LoadingState rows={4} />}
      {q.error && !q.data && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && q.data.length === 0 && !adding && <EmptyState title="No categories" body="Add a category to start grouping companies by sector." />}
      {q.data && q.data.length > 0 && <Card className="divide-y divide-line">{q.data.map((c) => <CategoryRow key={c.id} cat={c} onChanged={q.reload} />)}</Card>}
    </Section>
  );
}

function CategoryRow({ cat, onChanged }: { cat: Row; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const toggle = useAction(); const del = useAction();
  const body = (over: Row = {}) => ({ name: cat.name, tier: cat.tier, keywords: cat.keywords ?? [], active: cat.active, ...over });
  if (editing) return <div className="p-3"><CategoryForm cat={cat} onDone={async (changed) => { setEditing(false); if (changed) await onChanged(); }} /></div>;
  return (
    <div className="px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-[13px] font-medium ${cat.active ? '' : 'text-muted line-through'}`}>{cat.name}</span>
        <Badge tone={cat.tier === 'primary' ? 'accent' : 'neutral'}>{cat.tier === 'primary' ? 'Primary' : 'Secondary'}</Badge>
        <span className="tabular text-muted">{cat.company_count} {cat.company_count === 1 ? 'company' : 'companies'}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-muted">{cat.active ? 'Active' : 'Inactive'}</span>
          <Switch checked={cat.active} disabled={toggle.pending} label={`${cat.name} active`} onChange={(v) => toggle.run(async () => { await api(`/categories/${cat.id}`, { method: 'PATCH', body: body({ active: v }) }); await onChanged(); })} />
          <Button size="sm" variant="ghost" aria-label={`Edit ${cat.name}`} onClick={() => setEditing(true)}><Pencil className="size-3.5" /></Button>
          <Button size="sm" variant="ghost" aria-label={`Delete ${cat.name}`} onClick={() => setConfirm(true)}><Trash2 className="size-3.5" /></Button>
        </div>
      </div>
      {cat.keywords?.length > 0 && <p className="mt-1 text-muted">Keywords: {cat.keywords.join(', ')}</p>}
      {confirm && (
        <div role="alertdialog" aria-label={`Confirm delete ${cat.name}`} className="mt-2 space-y-2 rounded-md border border-bad/30 bg-bad-soft p-3 text-bad">
          <p>Delete “{cat.name}”? It is removed from {cat.company_count} {cat.company_count === 1 ? 'company' : 'companies'}; the companies themselves are kept.</p>
          <div className="flex gap-2"><Button size="sm" variant="danger" loading={del.pending} onClick={() => del.run(async () => { await api(`/categories/${cat.id}`, { method: 'DELETE' }); toast('Category deleted', 'success'); await onChanged(); })}>Yes, delete</Button><Button size="sm" onClick={() => setConfirm(false)}>Cancel</Button></div>
        </div>
      )}
    </div>
  );
}

function CategoryForm({ cat, onDone }: { cat?: Row; onDone: (changed: boolean) => void | Promise<void> }) {
  const [name, setName] = useState<string>(cat?.name ?? '');
  const [tier, setTier] = useState<string>(cat?.tier ?? 'primary');
  const [keywords, setKeywords] = useState<string[]>(cat?.keywords ?? []);
  const act = useAction();
  const save = () => act.run(async () => {
    if (cat) await api(`/categories/${cat.id}`, { method: 'PATCH', body: { name: name.trim(), tier, keywords, active: cat.active } });
    else await api('/categories', { method: 'POST', body: { name: name.trim(), tier, keywords } });
    toast(cat ? 'Category saved' : 'Category added', 'success');
    await onDone(true);
  });
  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus /></Field>
        <Field label="Tier"><Select value={tier} onChange={(e) => setTier(e.target.value)}><option value="primary">Primary</option><option value="secondary">Secondary</option></Select></Field>
      </div>
      <ChipListEditor label="Keywords" value={keywords} onChange={setKeywords} hint="Lower-case words or phrases that indicate this sector." />
      {act.error && <p role="alert" className="text-xs text-bad">{act.error}</p>}
      <div className="flex gap-2"><Button variant="primary" size="sm" loading={act.pending} disabled={!name.trim()} onClick={save}>{cat ? 'Save category' : 'Add category'}</Button><Button size="sm" onClick={() => void onDone(false)}>Cancel</Button></div>
    </div>
  );
}

// ───────────────────────── lists ─────────────────────────

function Lists() {
  const q = useApi<Row[]>('/lists');
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const create = useAction(); const del = useAction();
  return (
    <Section title="Company lists" hint="Your own groupings, for example “Dream 20” or “Met at an event”. Add companies to a list from the company page. Deleting a list never deletes companies.">
      <Card className="space-y-3 p-3">
        <form className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void create.run(async () => { await api('/lists', { method: 'POST', body: { name: name.trim(), description: desc.trim() || undefined } }); setName(''); setDesc(''); toast('List created', 'success'); await q.reload(); }); }}>
          <Field label="New list name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
          <Field label="Description (optional)"><Input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} /></Field>
          <Button type="submit" variant="primary" loading={create.pending} disabled={!name.trim()}><Plus className="size-3.5" />Create list</Button>
        </form>
      </Card>
      {q.loading && !q.data && <LoadingState rows={2} />}
      {q.error && !q.data && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && q.data.length === 0 && <p className="text-xs text-muted">No lists yet.</p>}
      {q.data && q.data.length > 0 && (
        <Card className="divide-y divide-line">{q.data.map((l) => (
          <div key={l.id} className="px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium">{l.name}</span><span className="tabular text-muted">{l.size} {l.size === 1 ? 'company' : 'companies'}</span>
              <Button size="sm" variant="ghost" className="ml-auto" aria-label={`Delete list ${l.name}`} onClick={() => setConfirm(l.id)}><Trash2 className="size-3.5" /></Button></div>
            {l.description && <p className="mt-0.5 text-muted">{l.description}</p>}
            {confirm === l.id && (
              <div role="alertdialog" aria-label={`Confirm delete list ${l.name}`} className="mt-2 space-y-2 rounded-md border border-bad/30 bg-bad-soft p-3 text-bad">
                <p>Delete the list “{l.name}”? The {l.size} {l.size === 1 ? 'company stays' : 'companies stay'} tracked.</p>
                <div className="flex gap-2"><Button size="sm" variant="danger" loading={del.pending} onClick={() => del.run(async () => { await api(`/lists/${l.id}`, { method: 'DELETE' }); setConfirm(null); toast('List deleted', 'success'); await q.reload(); })}>Yes, delete</Button><Button size="sm" onClick={() => setConfirm(null)}>Cancel</Button></div>
              </div>
            )}
          </div>))}</Card>
      )}
    </Section>
  );
}
