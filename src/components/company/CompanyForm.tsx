'use client';
import Link from 'next/link';
import { useState } from 'react';
import clsx from 'clsx';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/client/api';
import { STAGE_LABEL } from '@/lib/client/format';
import { toast } from '@/lib/client/hooks';
import type { Row } from '@/lib/client/types';
import { errText } from './CompanyCard';

const STAGES = ['unknown', 'pre_seed', 'seed', 'series_a', 'series_b', 'series_c_plus', 'bootstrapped', 'public', 'acquired'];

function Chips({ label, items, selected, onToggle, empty }: { label: string; items: Row[]; selected: string[]; onToggle: (id: string) => void; empty: string }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-medium text-muted">{label}</legend>
      {items.length === 0 ? <p className="text-[11px] text-faint">{empty}</p> : (
        <div className="flex flex-wrap gap-1">{items.map((i) => {
          const on = selected.includes(i.id);
          return <button key={i.id} type="button" aria-pressed={on} onClick={() => onToggle(i.id)} className={clsx('rounded-md border px-2 py-1 text-xs transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-muted hover:text-fg')}>{i.name}</button>;
        })}</div>
      )}
    </fieldset>
  );
}

/** Add-company / edit-company modal. In edit mode only changed fields are sent, so untouched data keeps its provenance. */
export function CompanyForm({ open, onClose, company, categories, lists, onSaved }: { open: boolean; onClose: () => void; company?: Row | null; categories: Row[]; lists: Row[]; onSaved: (id: string) => void }) {
  const edit = !!company;
  const initial = {
    name: company?.name ?? '', website: company?.website ?? '', careers_url: company?.careers_url ?? '', linkedin_url: company?.linkedin_url ?? '', hq_city: company?.hq_city ?? '',
    stage: company?.stage ?? 'unknown', notes: company?.notes ?? '', category_ids: (company?.categories ?? []).map((k: Row) => k.id) as string[], list_ids: (company?.lists ?? []).map((l: Row) => l.id) as string[],
  };
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{ id: string; by?: string } | null>(null);
  const set = <K extends keyof typeof initial>(k: K, v: (typeof initial)[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: 'category_ids' | 'list_ids', id: string) => setF((x) => ({ ...x, [k]: x[k].includes(id) ? x[k].filter((i) => i !== id) : [...x[k], id] }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setExisting(null);
    if (!f.name.trim()) { setError('Company name is required.'); return; }
    setBusy(true);
    try {
      const text = (k: 'website' | 'careers_url' | 'linkedin_url' | 'hq_city' | 'notes') => f[k].trim();
      if (edit) {
        const body: Record<string, unknown> = {};
        if (f.name.trim() !== initial.name) body.name = f.name.trim();
        for (const k of ['website', 'careers_url', 'linkedin_url', 'hq_city', 'notes'] as const) if (text(k) !== String(initial[k]).trim()) body[k] = text(k) || null;
        if (f.stage !== initial.stage) body.stage = f.stage;
        if ([...f.category_ids].sort().join() !== [...initial.category_ids].sort().join()) body.category_ids = f.category_ids;
        if ([...f.list_ids].sort().join() !== [...initial.list_ids].sort().join()) body.list_ids = f.list_ids;
        if (!Object.keys(body).length) { onClose(); return; }
        await api(`/companies/${company!.id}`, { method: 'PATCH', body });
        toast('Company updated', 'success');
        onSaved(company!.id); onClose();
      } else {
        const body: Record<string, unknown> = { name: f.name.trim() };
        for (const k of ['website', 'careers_url', 'linkedin_url', 'hq_city', 'notes'] as const) if (text(k)) body[k] = text(k);
        if (f.stage !== 'unknown') body.stage = f.stage;
        if (f.category_ids.length) body.category_ids = f.category_ids;
        if (f.list_ids.length) body.list_ids = f.list_ids;
        const r = await api<{ id: string; created: boolean; matchedBy?: string }>('/companies', { method: 'POST', body });
        if (!r.created) { setExisting({ id: r.id, by: r.matchedBy }); return; }
        toast(`${f.name.trim()} added`, 'success');
        setF(initial); onSaved(r.id); onClose();
      }
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={edit ? `Edit ${company!.name}` : 'Add a company'} width="max-w-xl">
      <form onSubmit={submit} className="space-y-3" noValidate>
        {existing && (
          <div role="alert" className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-warn">
            Nothing was added: this company already exists{existing.by ? ` (matched by ${existing.by === 'fuzzy' ? 'a similar name' : existing.by})` : ''}. <Link href={`/companies/${existing.id}`} className="font-medium underline">Open the existing company</Link>
          </div>
        )}
        {error && <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">{error}</div>}
        <Field label="Company name *"><Input value={f.name} onChange={(e) => set('name', e.target.value)} required autoFocus maxLength={200} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Website" hint="Also becomes a monitored source (you can disable it)"><Input value={f.website} onChange={(e) => set('website', e.target.value)} placeholder="acme.com" inputMode="url" /></Field>
          <Field label="Careers page URL"><Input value={f.careers_url} onChange={(e) => set('careers_url', e.target.value)} placeholder="https://acme.com/careers" inputMode="url" /></Field>
          <Field label="LinkedIn URL"><Input value={f.linkedin_url} onChange={(e) => set('linkedin_url', e.target.value)} placeholder="https://linkedin.com/company/acme" inputMode="url" /></Field>
          <Field label="HQ city"><Input value={f.hq_city} onChange={(e) => set('hq_city', e.target.value)} placeholder="Bengaluru" /></Field>
          <Field label="Stage"><Select value={f.stage} onChange={(e) => set('stage', e.target.value)}>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</Select></Field>
        </div>
        <Chips label="Categories" items={categories} selected={f.category_ids} onToggle={(id) => toggle('category_ids', id)} empty="No categories defined yet." />
        {!edit && f.category_ids.length === 0 && <p className="-mt-1 text-[11px] text-faint">Leave empty to let the classifier suggest categories from the description.</p>}
        <Chips label="Lists" items={lists} selected={f.list_ids} onToggle={(id) => toggle('list_ids', id)} empty="No lists yet. Create one from the Companies page." />
        <Field label="Notes"><Textarea rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={10000} /></Field>
        <div className="flex justify-end gap-2 pt-1"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>{edit ? 'Save changes' : 'Add company'}</Button></div>
      </form>
    </Modal>
  );
}
