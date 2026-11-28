import { sql, type Sql } from '../db';
import { SIGNAL_BY_TYPE, type EvidenceLevel } from '../domain';
import type { SignalInput } from '../scoring/types';

export function evidenceFor(type: string, confidence: number, strength: number, origin: 'activity' | 'job'): EvidenceLevel {
  if (type === 'open_gtm_role' || origin === 'job') return 'confirmed_open_role';
  const def = SIGNAL_BY_TYPE[type];
  if (def?.group === 'hiring' || def?.group === 'founder') {
    if (type === 'founder_gtm_challenge' || type === 'founder_expansion_intent') return confidence >= 0.6 ? 'strong_inferred' : 'speculative';
    return confidence >= 0.55 ? 'explicit_hiring_intent' : 'strong_inferred';
  }
  return strength >= 70 && confidence >= 0.6 ? 'strong_inferred' : 'speculative';
}

export interface NewSignal {
  type: string; strength: number; confidence: number; summary: string; evidenceQuote?: string | null;
  activityId?: string | null; jobId?: string | null; sourceUrl?: string | null; occurredAt: Date;
  origin: 'heuristic' | 'ai' | 'job' | 'manual'; dedupeKey?: string;
}

const yyyymm = (d: Date) => d.toISOString().slice(0, 7);

/**
 * Upserts a signal. The same announcement reported by several outlets in the same month maps to one signal (strongest evidence wins),
 * so duplicate coverage cannot inflate the score.
 */
export async function recordSignal(companyId: string, s: NewSignal, db: Sql = sql()) {
  const def = SIGNAL_BY_TYPE[s.type];
  if (!def) return null;
  const occurred = s.occurredAt > new Date() ? new Date() : s.occurredAt;
  const key = s.dedupeKey ?? `${s.type}:${yyyymm(occurred)}`;
  const level = evidenceFor(s.type, s.confidence, s.strength, s.jobId ? 'job' : 'activity');
  const [r] = await db`insert into signals (company_id, activity_id, job_id, signal_type, signal_group, polarity, evidence_level, strength, confidence, summary, evidence_quote, source_url, occurred_at, origin, dedupe_key)
    values (${companyId}, ${s.activityId ?? null}, ${s.jobId ?? null}, ${s.type}, ${def.group}, ${def.polarity}, ${level}, ${Math.round(s.strength)}, ${s.confidence}, ${s.summary}, ${s.evidenceQuote ?? null}, ${s.sourceUrl ?? null}, ${occurred}, ${s.origin}, ${key})
    on conflict (company_id, signal_type, dedupe_key) do update set
      strength = greatest(signals.strength, excluded.strength), confidence = greatest(signals.confidence, excluded.confidence),
      occurred_at = greatest(signals.occurred_at, excluded.occurred_at),
      activity_id = case when excluded.confidence > signals.confidence then excluded.activity_id else signals.activity_id end,
      summary = case when excluded.confidence > signals.confidence then excluded.summary else signals.summary end,
      evidence_quote = case when excluded.confidence > signals.confidence then excluded.evidence_quote else signals.evidence_quote end,
      source_url = case when excluded.confidence > signals.confidence then excluded.source_url else signals.source_url end,
      evidence_level = case when excluded.confidence > signals.confidence then excluded.evidence_level else signals.evidence_level end
    returning id, (xmax = 0) as inserted`;
  await db`update companies set last_activity_at = greatest(coalesce(last_activity_at, ${occurred}), ${occurred}) where id = ${companyId}`;
  return { id: r.id as string, inserted: !!r.inserted };
}

export async function signalsForCompany(companyId: string, windowDays: number, db: Sql = sql()): Promise<(SignalInput & { id: string; sourceUrl: string | null; activityId: string | null; origin: string })[]> {
  const rows = await db`select * from signals where company_id = ${companyId} and not dismissed and occurred_at >= now() - make_interval(days => ${windowDays}) order by occurred_at desc`;
  return rows.map((r) => ({
    id: r.id, type: r.signal_type, group: r.signal_group, polarity: r.polarity, evidenceLevel: r.evidence_level, strength: r.strength, confidence: r.confidence,
    occurredAt: r.occurred_at, summary: r.summary, sourceUrl: r.source_url, activityId: r.activity_id, origin: r.origin,
  }));
}

export async function dismissSignal(id: string, dismissed = true, db: Sql = sql()) {
  await db`update signals set dismissed = ${dismissed} where id = ${id}`;
}

export interface SignalFilters { group?: string; polarity?: string; companyId?: string; days?: number; limit?: number }
export async function listSignals(f: SignalFilters = {}, db: Sql = sql()) {
  const days = f.days ?? 30;
  return db`select s.*, c.name as company_name, c.stage as company_stage, c.tracking_status
    from signals s join companies c on c.id = s.company_id
    where not s.dismissed and s.detected_at >= now() - make_interval(days => ${days})
      ${f.group ? db`and s.signal_group = ${f.group}` : db``} ${f.polarity ? db`and s.polarity = ${f.polarity}` : db``} ${f.companyId ? db`and s.company_id = ${f.companyId}` : db``}
      and c.tracking_status not in ('rejected','archived')
    order by s.occurred_at desc limit ${f.limit ?? 100}`;
}
