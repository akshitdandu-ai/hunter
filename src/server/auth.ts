// Single-user authentication. Works in both the Node runtime and Next's proxy (Web Crypto only; no Node-specific imports).
import { env } from './env';

export const SESSION_COOKIE = 'gtmr_session';
export const SESSION_DAYS = 14;

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export type AuthState = { ok: true; disabled: boolean } | { ok: false; reason: string };

/** Authentication must be explicitly configured. AUTH_DISABLED only works outside production. */
export function authConfig(): AuthState {
  if (env.authDisabled && !env.isProd) return { ok: true, disabled: true };
  if (!env.appPassword) return { ok: false, reason: 'APP_PASSWORD is not set' };
  if (env.sessionSecret.length < 32) return { ok: false, reason: 'SESSION_SECRET must be at least 32 characters' };
  return { ok: true, disabled: false };
}

export async function signSession(now = Date.now(), days = SESSION_DAYS): Promise<string> {
  const payload = b64u(enc.encode(JSON.stringify({ v: 1, exp: now + days * 86_400_000 })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env.sessionSecret), enc.encode(payload));
  return `${payload}.${b64u(sig)}`;
}

export async function verifySession(token: string | undefined | null, now = Date.now()): Promise<boolean> {
  if (!token || env.sessionSecret.length < 32) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.sessionSecret), fromB64u(sig), enc.encode(payload));
    if (!ok) return false;
    const { exp, v } = JSON.parse(new TextDecoder().decode(fromB64u(payload)));
    return v === 1 && typeof exp === 'number' && exp > now;
  } catch { return false; }
}

/** Constant-time password check (hashes both sides so length does not leak). */
export async function checkPassword(input: string): Promise<boolean> {
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(input)), crypto.subtle.digest('SHA-256', enc.encode(env.appPassword))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = env.appPassword ? 0 : 1;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function cookieFromHeader(header: string | null | undefined, name = SESSION_COOKIE): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return decodeURIComponent(v.join('=')); }
  return undefined;
}

export function sessionCookie(token: string, secure = env.isProd) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}
export const clearCookie = (secure = env.isProd) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;

// ───────── login throttling (per IP, in memory; also add a delay on every failure) ─────────
const attempts = new Map<string, { n: number; first: number }>();
const WINDOW = 15 * 60_000, MAX = 8;

export function throttleState(ip: string, now = Date.now()) {
  const a = attempts.get(ip);
  if (!a || now - a.first > WINDOW) return { blocked: false, retryAfter: 0 };
  return a.n >= MAX ? { blocked: true, retryAfter: Math.ceil((a.first + WINDOW - now) / 1000) } : { blocked: false, retryAfter: 0 };
}
export function recordFailure(ip: string, now = Date.now()) {
  const a = attempts.get(ip);
  if (!a || now - a.first > WINDOW) attempts.set(ip, { n: 1, first: now }); else a.n++;
}
export const recordSuccess = (ip: string) => attempts.delete(ip);
export const resetThrottle = () => attempts.clear();

/** Mutating requests must come from our own origin (CSRF defence in depth on top of SameSite=Lax). */
export function sameOrigin(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const origin = req.headers.get('origin');
  if (!origin) return true; // non-browser clients (curl, cron) send none; they still need the cookie/secret
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
  try { return new URL(origin).host === host; } catch { return false; }
}
