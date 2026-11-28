import crypto from 'node:crypto';

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const shortHash = (s: string, n = 16) => sha256(s).slice(0, n);

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

export function decodeEntities(s: string): string {
  return s
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** HTML → readable plain text (keeps paragraph/list breaks). */
export function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|section|article)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const COMPANY_SUFFIX = /\b(private limited|pvt\.? ?ltd\.?|pvt|limited|ltd\.?|inc\.?|incorporated|llp|llc|corp\.?|corporation|technologies|technology|labs?|co\.?)\b/g;

/** Dedupe key for company names: "Dcluttr Technologies Pvt. Ltd." → "dcluttr". */
export function normalizeCompanyName(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(COMPANY_SUFFIX, ' ')
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return base || name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function domainOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch { return null; }
}

const TRACKING_PARAMS = /^(utm_|fbclid|gclid|mc_|ref$|ref_|source$|src$|trk|igshid|cmpid|ocid|guccounter|guce_)/i;

/** Canonical URL used for duplicate detection (drops tracking params, fragments, www, trailing slash). */
export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.test(k)).sort(([a], [b]) => a.localeCompare(b));
    u.search = '';
    for (const [k, v] of keep) u.searchParams.append(k, v);
    let p = u.pathname.replace(/\/+$/, '');
    if (!p) p = '';
    return `${u.protocol}//${u.host}${p}${u.search}`;
  } catch { return url.trim(); }
}

const STOP = new Set('a an the of for in on at to and or with by from as is are be this that its it new has have will after before over into amid says say said'.split(' '));

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Title fingerprint: sorted unique significant tokens. Equal fingerprints ⇒ same headline modulo order/punctuation. */
export function titleFingerprint(title: string): string {
  return [...new Set(tokens(cleanTitle(title)))].sort().join(' ');
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const A = new Set(a), B = new Set(b);
  if (!A.size && !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[-–—|/,@:]+/g, ' ')
    .replace(/\b(m\/f|f\/m|remote|hybrid|onsite|on-site|contract|full[- ]?time|immediate joiner)\b/g, ' ')
    .replace(/[^a-z0-9\s+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function isoOrNull(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const daysBetween = (a: Date | number, b: Date | number) => Math.abs(+new Date(a) - +new Date(b)) / 86_400_000;
export const ageDays = (d: Date | string | null | undefined, now = new Date()) => (d ? (+now - +new Date(d)) / 86_400_000 : Infinity);
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Removes a trailing " - Publisher" (Google News style) so the same story from several outlets compares equal. */
export function cleanTitle(title: string): string {
  return title.replace(/\s+[-–—|]\s+[A-Z][\w.&'’ ]{2,40}$/, '').trim();
}
