'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from './api';

export interface Query<T> { data: T | undefined; error: string | null; loading: boolean; reload: () => Promise<void>; setData: (d: T) => void }

/** Minimal fetch hook: loads on mount and when `path` changes, keeps previous data while reloading, exposes reload(). */
export function useApi<T = any>(path: string | null): Query<T> {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try { const d = await api<T>(path); if (id === seq.current) { setData(d); setError(null); } }
    catch (e) { if (id === seq.current) setError(e instanceof ApiError || e instanceof Error ? e.message : 'Request failed'); }
    finally { if (id === seq.current) setLoading(false); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** Filter state stored in the URL (shareable, survives reload). Setting a key to '' removes it. */
export function useUrlState() {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  const get = (k: string) => sp.get(k) ?? '';
  const set = useCallback((patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (!v) next.delete(k); else next.set(k, v); }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }, [router, pathname, sp]);
  return { get, set, params: sp };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Runs an async action with pending/error state — used for buttons. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setPending(true); setError(null);
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); toast(e instanceof Error ? e.message : 'Failed', 'error'); } finally { setPending(false); }
  }, []);
  return { pending, error, run };
}

// ── tiny toast bus ──
type ToastMsg = { id: number; text: string; kind: 'info' | 'error' | 'success' };
const listeners = new Set<(t: ToastMsg) => void>();
let tid = 0;
export function toast(text: string, kind: ToastMsg['kind'] = 'info') { const t = { id: ++tid, text, kind }; listeners.forEach((l) => l(t)); }
export function onToast(fn: (t: ToastMsg) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export type { ToastMsg };
