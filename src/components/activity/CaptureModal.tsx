'use client';
import { CheckCircle2, Copy, Search, X } from 'lucide-react';
import { useState } from 'react';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui/primitives';
import { ErrorState } from '@/components/common/states';
import { api, qs } from '@/lib/client/api';
import { toast, useAction, useApi, useDebounced } from '@/lib/client/hooks';
import type { Page, Row } from '@/lib/client/types';

interface CaptureResult { activityId: string | null; inserted: boolean; duplicate: boolean; analysis: { signals: number; companyId: string | null; discoveredCompanyId: string | null; source: 'ai' | 'heuristic' } | null }

export function CaptureModal({ open, onClose, onCaptured }: { open: boolean; onClose: () => void; onCaptured?: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Capture from LinkedIn or the web" width="max-w-xl">
      <CaptureForm onClose={onClose} onCaptured={onCaptured} />
    </Modal>
  );
}

function CompanyPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (c: { id: string; name: string } | null) => void }) {
  const [text, setText] = useState('');
  const d = useDebounced(text.trim(), 300);
  const q = useApi<Page>(d.length >= 2 ? `/companies${qs({ q: d, limit: 6 })}` : null);
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-line-strong bg-surface-2 px-2.5 py-1.5 text-[13px]">
        <span className="truncate font-medium">{value.name}</span>
        <button type="button" onClick={() => onChange(null)} className="text-muted hover:text-fg" aria-label={`Remove company ${value.name}`}><X className="size-3.5" /></button>
      </div>
    );
  }
  const results = d.length >= 2 ? q.data?.rows ?? [] : [];
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-faint" aria-hidden />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search your companies…" className="pl-7" aria-label="Search companies" />
      </div>
      {d.length >= 2 && (
        <ul className="mt-1 max-h-40 overflow-y-auto rounded-md border border-line bg-surface text-[13px]" aria-live="polite">
          {q.loading && results.length === 0 && <li className="px-2.5 py-1.5 text-xs text-muted">Searching…</li>}
          {!q.loading && !q.error && results.length === 0 && <li className="px-2.5 py-1.5 text-xs text-muted">No matching company. Leave this empty and the app will try to match one from the text.</li>}
          {q.error && <li className="px-2.5 py-1.5 text-xs text-bad">{q.error}</li>}
          {results.map((c: Row) => (
            <li key={c.id}><button type="button" onClick={() => { onChange({ id: c.id, name: c.name }); setText(''); }} className="flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-surface-2">{c.name}<span className="text-xs text-muted">{c.hq_city ?? ''}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CaptureForm({ onClose, onCaptured }: { onClose: () => void; onCaptured?: () => void }) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [author, setAuthor] = useState('');
  const [isLeader, setIsLeader] = useState(false);
  const [kind, setKind] = useState<'post' | 'article' | 'job' | 'announcement'>('post');
  const [company, setCompany] = useState<{ id: string; name: string } | null>(null);
  const [result, setResult] = useState<CaptureResult | null>(null);
  const act = useAction();
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const r = await act.run(async () => {
      try {
        return await api<CaptureResult>('/activities/capture', { method: 'POST', body: { url: url.trim(), text: text.trim(), author: author.trim() || undefined, isLeader, kind, companyId: company?.id } });
      } catch (x) {
        const m = x instanceof Error ? x.message : 'Capture failed';
        const issues = (x as { issues?: { path: string; message: string }[] }).issues;
        setErr(issues?.length ? `${m}: ${issues.map((i) => `${i.path} ${i.message}`).join('; ')}` : m);
        throw x;
      }
    });
    if (r) { setResult(r); onCaptured?.(); toast(r.inserted ? 'Captured' : 'Already captured', 'success'); }
  };

  if (result) {
    return (
      <div className="space-y-3 text-[13px]">
        <div className="flex items-start gap-2">
          {result.inserted ? <CheckCircle2 className="mt-0.5 size-4 text-good" aria-hidden /> : <Copy className="mt-0.5 size-4 text-warn" aria-hidden />}
          <div>
            <div className="font-medium">{result.inserted ? 'Captured and analysed' : 'Already in your feed'}</div>
            <p className="text-xs text-muted">{result.inserted
              ? (result.duplicate ? 'It matched an existing item, so it was recorded as another sighting rather than a new card.' : 'It was added to the feed.')
              : 'This URL was captured before (or matches an existing item). Nothing new was added; the existing text was refreshed.'}</p>
          </div>
        </div>
        {result.analysis ? (
          <ul className="space-y-1 rounded-md bg-surface-2 px-3 py-2 text-xs">
            <li><span className="text-muted">Signals found:</span> <span className="font-medium">{result.analysis.signals}</span>{result.analysis.signals === 0 && <span className="text-muted"> — nothing in the text matched a tracked hiring/funding/growth signal</span>}</li>
            <li><span className="text-muted">Analysis:</span> {result.analysis.source === 'ai' ? 'AI model' : 'Rule-based (no AI key, or the model was unavailable)'}</li>
            <li><span className="text-muted">Company:</span> {result.analysis.companyId ? 'matched to one of your companies' : 'no company matched'}{result.analysis.discoveredCompanyId ? ' · a newly seen company was queued in Discover for your review' : ''}</li>
          </ul>
        ) : result.inserted ? <p className="text-xs text-muted">It was filed as a duplicate, so no separate analysis ran.</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => { setResult(null); setUrl(''); setText(''); setAuthor(''); setIsLeader(false); setCompany(null); }}>Capture another</Button>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="rounded-md bg-info-soft px-3 py-2 text-xs leading-relaxed text-info">
        This is the compliant way to bring LinkedIn content in: you paste the URL and text yourself. <strong>No automated access to LinkedIn is used</strong> — nothing is scraped or fetched from LinkedIn. The text goes through the same dedupe, analysis and scoring as every other source.
      </p>
      <Field label="URL of the post, article or job *"><Input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/posts/…" autoFocus /></Field>
      <Field label="Pasted text *" hint="At least 10 characters. Paste the post or the job description as you see it."><Textarea required minLength={10} rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the text here" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Author"><Input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Name of the person who posted" /></Field>
        <Field label="Kind"><Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="post">Post</option><option value="article">Article</option><option value="job">Job</option><option value="announcement">Announcement</option></Select></Field>
      </div>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={isLeader} onChange={(e) => setIsLeader(e.target.checked)} className="size-4 accent-[var(--accent)]" />The author is a founder or leader at the company</label>
      <div className="space-y-1"><span className="text-xs font-medium text-muted">Company (optional)</span><CompanyPicker value={company} onChange={setCompany} /></div>
      {(err || act.error) && <ErrorState error={err ?? act.error ?? ''} />}
      <div className="flex justify-end gap-2"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={act.pending}>Capture</Button></div>
    </form>
  );
}
