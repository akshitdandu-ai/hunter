import { env } from '../env';
import { parseRobots, robotsAllows, type RobotsRules } from './robots';

export interface HttpOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  /** Minimum ms between requests to the same host. */
  minIntervalMs?: number;
  retries?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  maxBytes?: number;
}

export class HttpError extends Error {
  constructor(message: string, public status: number | null, public url: string, public kind: 'http' | 'network' | 'robots' | 'size' | 'timeout') { super(message); }
}

export interface HttpClient {
  getText(url: string, opts?: { headers?: Record<string, string>; respectRobots?: boolean; accept?: string; maxBytes?: number }): Promise<{ text: string; status: number; finalUrl: string }>;
  getJson<T = unknown>(url: string, opts?: { headers?: Record<string, string>; maxBytes?: number }): Promise<T>;
  robotsAllowed(url: string): Promise<boolean>;
  stats: { requests: number; retries: number; robotsBlocked: number };
}

export function createHttpClient(o: HttpOptions = {}): HttpClient {
  const f = o.fetchImpl ?? fetch;
  const ua = o.userAgent ?? env.userAgent;
  // Per-host politeness delay. Skipped only under the test runner (where all traffic is mocked or blocked).
  const minInterval = process.env.VITEST ? 0 : (o.minIntervalMs ?? 800);
  const retries = o.retries ?? 3;
  const timeout = o.timeoutMs ?? 20_000;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const backoff = Number(process.env.HTTP_BACKOFF_MS ?? 1000); // base for exponential backoff (tests set 0)
  const defaultMaxBytes = o.maxBytes ?? 20_000_000;
  const lastAt = new Map<string, number>();
  const robotsCache = new Map<string, { at: number; rules: RobotsRules | null }>();
  const stats = { requests: 0, retries: 0, robotsBlocked: 0 };

  async function throttle(host: string, extra = 0) {
    const wait = Math.max(minInterval, extra * 1000) - (Date.now() - (lastAt.get(host) ?? 0));
    if (wait > 0) await sleep(wait);
    lastAt.set(host, Date.now());
  }

  async function robots(url: string): Promise<RobotsRules | null> {
    const u = new URL(url);
    const hit = robotsCache.get(u.origin);
    if (hit && Date.now() - hit.at < 3_600_000) return hit.rules;
    let rules: RobotsRules | null = null;
    try {
      await throttle(u.host);
      const res = await f(`${u.origin}/robots.txt`, { headers: { 'user-agent': ua }, signal: AbortSignal.timeout(10_000) });
      // 4xx ⇒ no robots file ⇒ allowed. 5xx ⇒ treat as disallow-all to be safe.
      if (res.ok) rules = parseRobots(await res.text(), ua);
      else if (res.status >= 500) rules = { rules: [{ allow: false, pattern: '/' }], crawlDelay: null };
    } catch { rules = null; }
    robotsCache.set(u.origin, { at: Date.now(), rules });
    return rules;
  }

  async function robotsAllowed(url: string) {
    const r = await robots(url);
    if (!r) return true;
    const u = new URL(url);
    return robotsAllows(r, u.pathname + u.search);
  }

  async function request(url: string, init: { headers?: Record<string, string>; respectRobots?: boolean; accept?: string; maxBytes?: number }) {
    const maxBytes = init.maxBytes ?? defaultMaxBytes;
    const host = new URL(url).host;
    if (init.respectRobots) {
      if (!(await robotsAllowed(url))) { stats.robotsBlocked++; throw new HttpError(`robots.txt disallows ${url}`, null, url, 'robots'); }
    }
    let lastErr: HttpError | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const crawlDelay = init.respectRobots ? (robotsCache.get(new URL(url).origin)?.rules?.crawlDelay ?? 0) : 0;
      await throttle(host, crawlDelay);
      stats.requests++;
      try {
        const res = await f(url, { headers: { 'user-agent': ua, accept: init.accept ?? '*/*', ...init.headers }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
        if (res.status === 429 || res.status >= 500) {
          const ra = Number(res.headers.get('retry-after'));
          lastErr = new HttpError(`HTTP ${res.status} from ${host}`, res.status, url, 'http');
          if (attempt < retries) {
            stats.retries++;
            await sleep(Math.min(60_000, Number.isFinite(ra) && ra > 0 && backoff > 0 ? ra * 1000 : backoff * 2 ** attempt + Math.random() * backoff * 0.3));
            continue;
          }
          throw lastErr;
        }
        if (!res.ok) throw new HttpError(`HTTP ${res.status} from ${host}`, res.status, url, 'http');
        const text = await res.text();
        if (text.length > maxBytes) throw new HttpError(`response too large (${text.length} bytes)`, res.status, url, 'size');
        return { text, status: res.status, finalUrl: res.url || url };
      } catch (e) {
        if (e instanceof HttpError) { if (e.status !== null && e.status < 500 && e.status !== 429) throw e; lastErr = e; if (attempt >= retries) throw e; continue; }
        const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
        lastErr = new HttpError(timedOut ? `timeout after ${timeout}ms` : `network error: ${e instanceof Error ? e.message : e}`, null, url, timedOut ? 'timeout' : 'network');
        if (attempt < retries) { stats.retries++; await sleep(backoff * 2 ** attempt + Math.random() * backoff * 0.3); continue; }
        throw lastErr;
      }
    }
    throw lastErr ?? new HttpError('request failed', null, url, 'network');
  }

  return {
    stats, robotsAllowed,
    getText: (url, opts = {}) => request(url, opts),
    async getJson<T>(url: string, opts: { headers?: Record<string, string>; maxBytes?: number } = {}) {
      const r = await request(url, { headers: opts.headers, accept: 'application/json', maxBytes: opts.maxBytes });
      try { return JSON.parse(r.text) as T; } catch { throw new HttpError(`invalid JSON from ${new URL(url).host}`, r.status, url, 'http'); }
    },
  };
}
