'use client';
import { useState } from 'react';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import { ErrorState } from '@/components/common/states';
import { api } from '@/lib/client/api';
import { toast, useAction } from '@/lib/client/hooks';
import type { Row } from '@/lib/client/types';

export function ContactForm({ open, onClose, companies, defaultCompanyId, onSaved }: { open: boolean; onClose: () => void; companies: Row[]; defaultCompanyId?: string; onSaved?: (contact: Row) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add contact">
      <Form onClose={onClose} companies={companies} defaultCompanyId={defaultCompanyId} onSaved={onSaved} />
    </Modal>
  );
}

function Form({ onClose, companies, defaultCompanyId, onSaved }: { onClose: () => void; companies: Row[]; defaultCompanyId?: string; onSaved?: (contact: Row) => void }) {
  const [companyId, setCompanyId] = useState(defaultCompanyId ?? '');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [why, setWhy] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const act = useAction();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const r = await act.run(async () => {
      try {
        return await api<Row>('/contacts', { method: 'POST', body: {
          company_id: companyId || null, name: name.trim(), title: title.trim() || null, profile_url: profileUrl.trim() || null, why_relevant: why.trim() || null, notes: notes.trim() || null, provenance: 'manual',
        } });
      } catch (x) {
        const m = x instanceof Error ? x.message : 'Could not save';
        const issues = (x as { issues?: { path: string; message: string }[] }).issues;
        setErr(issues?.length ? `${m}: ${issues.map((i) => `${i.path} ${i.message}`).join('; ')}` : m);
        throw x;
      }
    });
    if (r) { toast('Contact saved', 'success'); onSaved?.(r); onClose(); }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-muted">Add someone you know about. Only what you enter is stored — contact details are never looked up or invented.</p>
      <Field label="Company"><Select value={companyId} onChange={(e) => setCompanyId(e.target.value)}><option value="">No company</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name *"><Input required value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus /></Field>
        <Field label="Title" hint="Used to work out their role (e.g. Founder, Head of Growth)."><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      </div>
      <Field label="Profile URL"><Input type="url" value={profileUrl} onChange={(e) => setProfileUrl(e.target.value)} placeholder="https://www.linkedin.com/in/…" /></Field>
      <Field label="Why relevant"><Textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} placeholder="e.g. Founder; posted about hiring a GTM lead" /></Field>
      <Field label="Notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} /></Field>
      {err && <ErrorState error={err} />}
      <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={act.pending}>Save contact</Button></div>
    </form>
  );
}
