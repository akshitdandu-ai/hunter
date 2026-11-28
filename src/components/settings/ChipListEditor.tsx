'use client';
import clsx from 'clsx';
import { Plus, Trash2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Dot, Input } from '@/components/ui/primitives';
import { ApiError, api } from '@/lib/client/api';
import { toast } from '@/lib/client/hooks';

/** Editable list of short strings (chips). Enter or comma adds; the x on a chip removes; text left in the box is added on blur. */
export function ChipListEditor({ label, value, onChange, placeholder = 'Type and press Enter', hint, className, emptyText = 'None yet' }: {
  label: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string; hint?: React.ReactNode; className?: string; emptyText?: string;
}) {
  const [text, setText] = useState('');
  const id = useId();
  const add = (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const have = new Set(value.map((v) => v.toLowerCase()));
    const next = [...value];
    for (const p of parts) if (!have.has(p.toLowerCase())) { next.push(p); have.add(p.toLowerCase()); }
    if (next.length !== value.length) onChange(next);
    setText('');
  };
  return (
    <div className={clsx('space-y-1', className)}>
      <label htmlFor={id} className="text-xs font-medium text-muted">{label}</label>
      <div className="flex flex-wrap gap-1.5 rounded-md border border-line-strong bg-surface p-1.5 focus-within:border-accent">
        {value.length === 0 && <span className="px-1 py-0.5 text-xs text-faint">{emptyText}</span>}
        {value.map((v, i) => (
          <span key={`${v}-${i}`} className="inline-flex items-center gap-1 rounded bg-surface-2 py-0.5 pl-1.5 pr-0.5 text-xs text-fg">
            {v}
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${v} from ${label}`} className="rounded p-0.5 text-muted hover:bg-line hover:text-fg"><X className="size-3" /></button>
          </span>
        ))}
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text); } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1)); }}
          onBlur={() => add(text)}
          className="h-6 min-w-32 flex-1 bg-transparent px-1 text-[13px] text-fg placeholder:text-faint focus:outline-none" />
      </div>
      {hint && <p className="text-[11px] text-faint">{hint}</p>}
    </div>
  );
}

/** Editable list of sentences (one input per line) for longer entries such as experience bullets. */
export function LineListEditor({ label, value, onChange, addLabel = 'Add line', placeholder }: { label: string; value: string[]; onChange: (v: string[]) => void; addLabel?: string; placeholder?: string }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-muted">{label}</legend>
      {value.length === 0 && <p className="text-xs text-faint">None yet</p>}
      {value.map((v, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Input value={v} placeholder={placeholder} aria-label={`${label} ${i + 1}`} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button size="sm" variant="ghost" aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...value, ''])}><Plus className="size-3" />{addLabel}</Button>
    </fieldset>
  );
}

/** Number input that tolerates an empty box while typing; commits only finite numbers and restores the last value on blur. */
export function NumberInput({ label, value, onChange, min, max, step = 1, hint, error, className, suffix }: {
  label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; hint?: React.ReactNode; error?: string; className?: string; suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (t !== '' && Number(t) === value ? t : String(value))); }, [value]);
  return (
    <label className={clsx('block space-y-1', className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="flex items-center gap-1.5">
        <Input type="number" inputMode="decimal" value={text} min={min} max={max} step={step} aria-invalid={!!error}
          onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(n); }}
          onBlur={() => setText(String(value))} className={clsx('tabular', error && 'border-bad')} />
        {suffix && <span className="shrink-0 text-xs text-muted">{suffix}</span>}
      </span>
      {error && <span className="block text-[11px] text-bad">{error}</span>}
      {hint && <span className="block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

/** Row with a title/description and a control on the right (used for switches). */
export function ToggleRow({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <div className="min-w-0"><div className="text-[13px] font-medium">{title}</div>{description && <p className="mt-0.5 text-xs text-muted">{description}</p>}</div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

/** Multi-select as a row of toggle buttons (aria-pressed). */
export function ToggleChips<T extends string>({ label, options, value, onChange, hint }: { label: string; options: { id: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; hint?: React.ReactNode }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-medium text-muted">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.id);
          return <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}
            className={clsx('h-7 rounded-md border px-2.5 text-xs font-medium transition-colors', on ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong bg-surface text-muted hover:text-fg')}>{o.label}</button>;
        })}
      </div>
      {hint && <p className="text-[11px] text-faint">{hint}</p>}
    </fieldset>
  );
}

export interface Issue { path: string; message: string }

/** Local draft of one settings section with dirty tracking, server validation issues and PUT /settings/:key. */
export function useSettingsSection<T extends object>(key: string, remote: T, onSaved: (v: T) => void) {
  const [draft, setDraft] = useState<T>(remote);
  const [saving, setSaving] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const remoteJson = JSON.stringify(remote);
  const lastRemote = useRef(remoteJson);
  useEffect(() => { if (lastRemote.current !== remoteJson) { lastRemote.current = remoteJson; setDraft(remote); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [remoteJson]);
  const dirty = useMemo(() => JSON.stringify(draft) !== remoteJson, [draft, remoteJson]);
  useEffect(() => {
    if (!dirty) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [dirty]);

  const patch = (p: Partial<T>) => setDraft((d) => ({ ...d, ...p }));
  const save = async (override?: T): Promise<boolean> => {
    setSaving(true); setIssues([]); setError(null);
    try {
      const saved = await api<T>(`/settings/${key}`, { method: 'PUT', body: override ?? draft });
      setDraft(saved); lastRemote.current = JSON.stringify(saved); onSaved(saved);
      toast('Settings saved', 'success');
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Save failed';
      setError(msg); setIssues(e instanceof ApiError ? e.issues ?? [] : []);
      toast(`Not saved: ${msg}`, 'error');
      return false;
    } finally { setSaving(false); }
  };
  const discard = () => { setDraft(remote); setIssues([]); setError(null); };
  /** Server validation message for a field path (e.g. "weights.role") or any nested path below it. */
  const err = (path: string) => issues.find((i) => i.path === path || i.path.startsWith(`${path}.`) || i.path.startsWith(`${path}[`))?.message;
  return { draft, setDraft, patch, dirty, saving, save, discard, issues, error, err };
}

/** Sticky save bar: unsaved indicator, field-level server issues, discard and save. */
export function SaveBar({ dirty, saving, onSave, onDiscard, issues, error, extra }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void; issues: Issue[]; error: string | null; extra?: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 space-y-2 border-t border-line bg-bg/95 px-1 py-2.5 backdrop-blur">
      {(error || issues.length > 0) && (
        <div role="alert" className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">
          <div className="font-medium">{error ?? 'Not saved'}</div>
          {issues.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4">{issues.map((i, n) => <li key={n}><code className="font-mono">{i.path || 'value'}</code>: {i.message}</li>)}</ul>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs" aria-live="polite">
          {dirty ? <><Dot tone="warn" /><span className="text-warn">Unsaved changes</span></> : <span className="text-muted">All changes saved</span>}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {extra}
          <Button onClick={onDiscard} disabled={!dirty || saving}>Discard</Button>
          <Button variant="primary" onClick={onSave} loading={saving} disabled={!dirty}>Save changes</Button>
        </div>
      </div>
    </div>
  );
}

/** Titled settings block. */
export function SettingsBlock({ title, description, children, className }: { title: string; description?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={clsx('rounded-lg border border-line bg-surface', className)}>
      <div className="border-b border-line px-4 py-2.5"><h3 className="text-[13px] font-semibold">{title}</h3>{description && <p className="mt-0.5 text-xs text-muted">{description}</p>}</div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}
