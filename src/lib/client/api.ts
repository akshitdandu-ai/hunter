'use client';
export class ApiError extends Error { constructor(message: string, public status: number, public issues?: { path: string; message: string }[]) { super(message); } }

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; throw new ApiError('Session expired', 401); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.issues);
  return data as T;
}

export const qs = (params: Record<string, string | number | boolean | undefined | null | string[]>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) { if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue; u.set(k, Array.isArray(v) ? v.join(',') : String(v)); }
  const s = u.toString();
  return s ? `?${s}` : '';
};
