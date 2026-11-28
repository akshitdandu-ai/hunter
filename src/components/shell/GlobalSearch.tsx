'use client';
import clsx from 'clsx';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import { useDebounced } from '@/lib/client/hooks';
import { humanize, relTime } from '@/lib/client/format';

interface Hit { type: string; id: string; title: string; subtitle: string | null; snippet: string | null; href: string; date: string | null; score: number | null }
const TYPE_LABEL: Record<string, string> = { companies: 'Companies', jobs: 'Jobs', people: 'People', posts: 'Posts', articles: 'Articles', signals: 'Signals', opportunities: 'Opportunities' };

export function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); } };
    const click = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', f); window.addEventListener('mousedown', click);
    return () => { window.removeEventListener('keydown', f); window.removeEventListener('mousedown', click); };
  }, []);

  useEffect(() => {
    if (dq.trim().length < 2) { setHits([]); setErr(null); return; }
    let live = true; setLoading(true);
    api<{ hits: Hit[] }>(`/search?q=${encodeURIComponent(dq)}&limit=5`).then((r) => { if (live) { setHits(r.hits); setIdx(0); setErr(null); } }).catch((e) => live && setErr(e.message)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [dq]);

  const go = (h: Hit) => { setOpen(false); setQ(''); router.push(h.href); };
  const grouped = Object.entries(hits.reduce<Record<string, Hit[]>>((a, h) => { (a[h.type] ??= []).push(h); return a; }, {}));
  const flat = grouped.flatMap(([, v]) => v);

  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-faint" />
      <input ref={ref} value={q} role="combobox" aria-expanded={open} aria-controls="gs-list" aria-label="Search everything"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, flat.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && flat[idx]) go(flat[idx]);
          else if (e.key === 'Escape') { setOpen(false); ref.current?.blur(); }
        }}
        placeholder="Search companies, jobs, people, posts…   ⌘K" className="h-8 w-full rounded-md border border-line-strong bg-surface pl-8 pr-2 text-[13px] placeholder:text-faint focus:border-accent focus:outline-none" />
      {open && dq.trim().length >= 2 && (
        <div id="gs-list" role="listbox" className="absolute left-0 right-0 top-9 z-40 max-h-[70vh] overflow-y-auto rounded-lg border border-line bg-surface shadow-xl">
          {loading && !hits.length && <div className="p-3 text-xs text-muted">Searching…</div>}
          {err && <div className="p-3 text-xs text-bad">{err}</div>}
          {!loading && !err && !hits.length && <div className="p-3 text-xs text-muted">No results for “{dq}”.</div>}
          {grouped.map(([type, list]) => (
            <div key={type}>
              <div className="sticky top-0 bg-surface-2 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{TYPE_LABEL[type] ?? humanize(type)}</div>
              {list.map((h) => {
                const i = flat.indexOf(h);
                return (
                  <button key={h.id} role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => go(h)} className={clsx('block w-full px-3 py-2 text-left', i === idx && 'bg-accent-soft')}>
                    <div className="flex items-center gap-2"><span className="truncate text-[13px] font-medium">{h.title}</span>{h.score != null && <span className="ml-auto text-[11px] text-muted tabular">{h.score}</span>}</div>
                    <div className="truncate text-[11px] text-muted">{[h.subtitle, h.date ? relTime(h.date) : null].filter(Boolean).join(' · ')}</div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
