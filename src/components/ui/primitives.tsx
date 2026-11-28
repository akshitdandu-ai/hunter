'use client';
import clsx from 'clsx';
import { Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { onToast, type ToastMsg } from '@/lib/client/hooks';

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md'; loading?: boolean };
export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...p }: BtnProps) {
  const v = {
    primary: 'bg-accent text-accent-fg hover:opacity-90',
    secondary: 'bg-surface border border-line-strong text-fg hover:bg-surface-2',
    ghost: 'text-muted hover:text-fg hover:bg-surface-2',
    danger: 'bg-bad-soft text-bad border border-bad/30 hover:opacity-90',
  }[variant];
  return (
    <button {...p} disabled={disabled || loading} className={clsx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap', size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]', v, className)}>
      {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}{children}
    </button>
  );
}

export function Card({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={clsx('rounded-lg border border-line bg-surface', className)}>{children}</div>;
}

export function Section({ title, hint, action, children, className }: { title: React.ReactNode; hint?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={clsx('space-y-2.5', className)}>
      <div className="flex items-end justify-between gap-3">
        <div><h2 className="text-[13px] font-semibold tracking-wide text-fg">{title}</h2>{hint && <p className="text-xs text-muted mt-0.5">{hint}</p>}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

type Tone = 'neutral' | 'accent' | 'good' | 'warn' | 'bad' | 'info';
const TONES: Record<Tone, string> = { neutral: 'bg-surface-2 text-muted', accent: 'bg-accent-soft text-accent', good: 'bg-good-soft text-good', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', info: 'bg-info-soft text-info' };
export function Badge({ tone = 'neutral', className, children, title }: { tone?: Tone; className?: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={clsx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap', TONES[tone], className)}>{children}</span>;
}

const field = 'w-full rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-fg placeholder:text-faint focus:border-accent focus:outline-none';
export const Input = ({ className, ...p }: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={clsx(field, 'h-8', className)} />;
export const Textarea = ({ className, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={clsx(field, 'py-1.5 leading-relaxed', className)} />;
export function Select({ className, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={clsx(field, 'h-8 pr-6', className)}>{children}</select>;
}
export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return <label className={clsx('block space-y-1', className)}><span className="text-xs font-medium text-muted">{label}</span>{children}{hint && <span className="block text-[11px] text-faint">{hint}</span>}</label>;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={clsx('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', checked ? 'bg-accent' : 'bg-line-strong')}>
      <span className={clsx('inline-block size-4 rounded-full bg-white transition-transform', checked ? 'translate-x-4.5' : 'translate-x-0.5')} />
    </button>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; count?: number }[]; className?: string }) {
  return (
    <div role="tablist" className={clsx('flex gap-0.5 overflow-x-auto border-b border-line', className)}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={clsx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors', value === t.id ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg')}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 text-[11px] text-faint tabular">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Drawer({ open, onClose, title, children, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title?: React.ReactNode; children: React.ReactNode; width?: string }) {
  useEffect(() => { if (!open) return; const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className={clsx('relative flex h-full w-full flex-col border-l border-line bg-surface shadow-xl', width)}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 text-sm font-semibold">{title}</div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close"><X className="size-4" /></Button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = 'max-w-lg' }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; width?: string }) {
  useEffect(() => { if (!open) return; const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className={clsx('relative max-h-[90vh] w-full overflow-y-auto rounded-lg border border-line bg-surface p-4 shadow-xl', width)}>
        <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">{title}</h3><Button variant="ghost" size="sm" onClick={onClose} aria-label="Close"><X className="size-4" /></Button></div>
        {children}
      </div>
    </div>
  );
}

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => onToast((t) => { setItems((x) => [...x, t]); setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), 4500); }), []);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={clsx('pointer-events-auto rounded-md border px-3 py-2 text-[13px] shadow-lg', t.kind === 'error' ? 'border-bad/40 bg-bad-soft text-bad' : t.kind === 'success' ? 'border-good/40 bg-good-soft text-good' : 'border-line bg-surface text-fg')}>{t.text}</div>
      ))}
    </div>
  );
}

export const Stat = ({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) => (
  <div className="rounded-lg border border-line bg-surface px-3 py-2.5"><div className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</div><div className="mt-0.5 text-xl font-semibold tabular">{value}</div>{hint && <div className="text-[11px] text-faint">{hint}</div>}</div>
);
export const Dot = ({ tone }: { tone: Tone }) => <span className={clsx('inline-block size-1.5 rounded-full', { neutral: 'bg-faint', accent: 'bg-accent', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', info: 'bg-info' }[tone])} />;
export type { Tone };
