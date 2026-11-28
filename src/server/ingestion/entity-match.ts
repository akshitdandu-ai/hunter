import type { Sql } from '../db';
import { domainOf, normalizeCompanyName } from '../lib/text';

export interface CompanyIndexEntry { id: string; name: string; normalized: string; domain: string | null; tracking_status: string }

export class CompanyIndex {
  private byDomain = new Map<string, CompanyIndexEntry>();
  private byNorm = new Map<string, CompanyIndexEntry>();
  entries: CompanyIndexEntry[] = [];

  static async load(db: Sql): Promise<CompanyIndex> {
    const idx = new CompanyIndex();
    const rows = await db`select id, name, normalized_name, domain, tracking_status from companies`;
    for (const r of rows) idx.add({ id: r.id, name: r.name, normalized: r.normalized_name, domain: r.domain, tracking_status: r.tracking_status });
    return idx;
  }

  add(e: CompanyIndexEntry) {
    this.entries.push(e);
    if (e.domain) this.byDomain.set(e.domain, e);
    this.byNorm.set(e.normalized, e);
  }

  match(hint: { name?: string | null; website?: string | null }): CompanyIndexEntry | null {
    const d = domainOf(hint.website);
    if (d && this.byDomain.has(d)) return this.byDomain.get(d)!;
    if (hint.name) {
      const n = normalizeCompanyName(hint.name);
      if (this.byNorm.has(n)) return this.byNorm.get(n)!;
    }
    return null;
  }

  /**
   * Finds tracked companies named in free text (a headline). Conservative: the company's display name must appear as a
   * capitalised whole word/phrase, and very short or generic names are ignored to avoid false matches.
   */
  findInText(text: string): CompanyIndexEntry[] {
    const out: CompanyIndexEntry[] = [];
    for (const e of this.entries) {
      if (e.name.length < 4 || e.tracking_status === 'rejected') continue;
      const re = new RegExp(`(^|[^A-Za-z0-9])${e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`);
      if (re.test(text)) out.push(e);
    }
    return out;
  }
}

/** Fuzzy (pg_trgm) fallback used when exact matching fails. Requires a very high similarity to avoid merging different companies. */
export async function fuzzyMatchCompany(db: Sql, name: string, threshold = 0.8): Promise<{ id: string; name: string; sim: number } | null> {
  const n = normalizeCompanyName(name);
  if (n.length < 4) return null;
  const [r] = await db`select id, name, similarity(normalized_name, ${n}) as sim from companies where normalized_name % ${n} order by sim desc limit 1`;
  if (r && Number(r.sim) >= threshold && r.name[0].toLowerCase() === name[0].toLowerCase()) return { id: r.id, name: r.name, sim: Number(r.sim) };
  return null;
}
