'use client';
import clsx from 'clsx';
import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Input, Select } from '@/components/ui/primitives';
import { useDebounced } from '@/lib/client/hooks';

export type FilterDef =
  | { type: 'search'; key: string; placeholder?: string }
  | { type: 'select'; key: string; label: string; options: { value: string; label: string }[] }
  | { type: 'toggle'; key: string; label: string };

/** URL-backed filter bar. `values` are the current URL params; `onChange` patches them ('' clears). */
export function FilterBar({ filters, values, onChange, className, right }: { filters: FilterDef[]; values: Record<string, string>; onChange: (patch: Record<string, string>) => void; className?: string; right?: React.ReactNode }) {
  const active = filters.filter((f) => values[f.key]).length;
  return (
    <div className={clsx('flex flex-wrap items-center gap-2', className)}>
      {filters.map((f) => {
        if (f.type === 'search') return <SearchBox key={f.key} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(v) => onChange({ [f.key]: v })} />;
        if (f.type === 'select') {
          return (
            <Select key={f.key} aria-label={f.label} value={values[f.key] ?? ''} onChange={(e) => onChange({ [f.key]: e.target.value })} className={clsx('w-auto max-w-44', values[f.key] && 'border-accent')}>
              <option value="">{f.label}</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          );
        }
        const on = values[f.key] === 'true';
        return <Button key={f.key} size="sm" variant={on ? 'primary' : 'secondary'} aria-pressed={on} onClick={() => onChange({ [f.key]: on ? '' : 'true' })}>{f.label}</Button>;
      })}
      {active > 0 && <Button size="sm" variant="ghost" onClick={() => onChange(Object.fromEntries(filters.map((f) => [f.key, ''])))}><X className="size-3" />Clear</Button>}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [v, setV] = useState(value);
  const d = useDebounced(v, 350);
  useEffect(() => setV(value), [value]);
  useEffect(() => { if (d !== value) onChange(d); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [d]);
  return (
    <div className="relative w-56">
      <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-faint" />
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder ?? 'Search…'} aria-label={placeholder ?? 'Search'} className="pl-7" />
    </div>
  );
}
