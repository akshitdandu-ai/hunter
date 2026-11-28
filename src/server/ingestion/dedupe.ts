import { jaccard, normalizeTitle, shortHash, tokens } from '../lib/text';

export const jobDedupeKey = (companyId: string, title: string, bucket: string) => shortHash(`${companyId}|${normalizeTitle(title)}|${bucket}`, 24);

export interface ActivityCandidate { id: string; title: string | null; canonical_url: string | null; dedupe_key: string; company_id: string | null; ts: number }

/**
 * Finds the existing activity that a new item duplicates, or null.
 *  - same canonical URL ⇒ duplicate
 *  - same title fingerprint ⇒ duplicate
 *  - near-identical headline (Jaccard ≥ 0.72 over ≥4 significant tokens) within `windowDays` and compatible company ⇒ duplicate (syndication / rewrites)
 */
export function findActivityDuplicate(
  item: { title: string | null; canonical: string; dedupeKey: string; companyId: string | null; ts: number },
  existing: ActivityCandidate[], windowDays = 21,
): ActivityCandidate | null {
  const byUrl = existing.find((e) => e.canonical_url === item.canonical);
  if (byUrl) return byUrl;
  const byKey = existing.find((e) => e.dedupe_key === item.dedupeKey && item.dedupeKey.split(' ').length >= 3);
  if (byKey) return byKey;
  const t = tokens(item.title ?? '');
  if (t.length < 4) return null;
  for (const e of existing) {
    if (Math.abs(e.ts - item.ts) > windowDays * 86_400_000) continue;
    if (item.companyId && e.company_id && item.companyId !== e.company_id) continue;
    if (jaccard(t, tokens(e.title ?? '')) >= 0.72) return e;
  }
  return null;
}
