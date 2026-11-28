import { ZodError } from 'zod';
import { authConfig, cookieFromHeader, sameOrigin, SESSION_COOKIE, verifySession } from '../auth';
import { log } from '../lib/logger';

export class HttpErr extends Error { constructor(public status: number, message: string, public extra?: Record<string, unknown>) { super(message); } }
export const notFound = (what = 'Not found') => new HttpErr(404, what);
export const badRequest = (msg: string) => new HttpErr(400, msg);

export interface Ctx { req: Request; url: URL; params: Record<string, string>; q: URLSearchParams; json<T = any>(): Promise<T>; text(): Promise<string> }
type Handler = (c: Ctx) => Promise<unknown | Response>;
interface Route { method: string; re: RegExp; keys: string[]; handler: Handler; auth: boolean }

const routes: Route[] = [];

export function route(method: string, pattern: string, handler: Handler, opts: { auth?: boolean } = {}) {
  const keys: string[] = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, auth: opts.auth ?? true });
}
export const get = (p: string, h: Handler, o?: { auth?: boolean }) => route('GET', p, h, o);
export const post = (p: string, h: Handler, o?: { auth?: boolean }) => route('POST', p, h, o);
export const patch = (p: string, h: Handler) => route('PATCH', p, h);
export const put = (p: string, h: Handler) => route('PUT', p, h);
export const del = (p: string, h: Handler) => route('DELETE', p, h);

export const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data, (_, v) => (typeof v === 'bigint' ? Number(v) : v)), { ...init, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(init.headers ?? {}) } });

export async function isAuthed(req: Request): Promise<boolean> {
  const cfg = authConfig();
  if (!cfg.ok) return false;
  if (cfg.disabled) return true;
  return verifySession(cookieFromHeader(req.headers.get('cookie'), SESSION_COOKIE));
}

export async function dispatch(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const matches = routes.filter((r) => r.re.test(path));
  const r = matches.find((m) => m.method === req.method);
  if (!r) return matches.length ? json({ error: 'Method not allowed' }, { status: 405 }) : json({ error: 'Not found' }, { status: 404 });
  if (!sameOrigin(req)) return json({ error: 'Cross-origin request blocked' }, { status: 403 });
  if (r.auth) {
    const cfg = authConfig();
    if (!cfg.ok) return json({ error: `Server is not configured: ${cfg.reason}` }, { status: 503 });
    if (!(await isAuthed(req))) return json({ error: 'Unauthorized' }, { status: 401 });
  }
  const m = r.re.exec(path)!;
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  let cached: string | undefined;
  const ctx: Ctx = {
    req, url, params, q: url.searchParams,
    text: async () => (cached ??= await req.text()),
    json: async () => { const t = await ctx.text(); if (!t) return {}; try { return JSON.parse(t); } catch { throw badRequest('Request body is not valid JSON'); } },
  };
  try {
    const out = await r.handler(ctx);
    return out instanceof Response ? out : json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof HttpErr) return json({ error: e.message, ...e.extra }, { status: e.status });
    if (e instanceof ZodError) return json({ error: 'Invalid input', issues: e.issues.slice(0, 8).map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 400 });
    const msg = e instanceof Error ? e.message : String(e);
    log.error('api error', { method: req.method, path, error: msg });
    // Never leak internals; surface a clear message for the one failure users can fix themselves.
    if (/ECONNREFUSED|DATABASE_URL|getaddrinfo|connect_timeout|password authentication/i.test(msg)) return json({ error: 'The database is unreachable. Check DATABASE_URL.' }, { status: 503 });
    return json({ error: 'Internal error' }, { status: 500 });
  }
}

export const num = (v: string | null, d?: number) => (v !== null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);
export const list = (v: string | null) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);
export const bool = (v: string | null) => (v === null || v === '' ? undefined : v === 'true' || v === '1');
