import { z } from 'zod';
import { sql, type Sql } from '../db';
import { ACTIVE_STAGES, PIPELINE_STAGES } from '../domain';

export const pipelineInputSchema = z.object({
  company_id: z.string().uuid(), opportunity_id: z.string().uuid().nullable().optional(), job_id: z.string().uuid().nullable().optional(), contact_id: z.string().uuid().nullable().optional(),
  role_title: z.string().max(300).nullable().optional(), stage: z.enum(PIPELINE_STAGES).optional(), source: z.string().max(200).nullable().optional(),
  score: z.number().int().min(0).max(100).nullable().optional(), notes: z.string().max(10000).nullable().optional(),
  next_follow_up_at: z.string().nullable().optional(), outcome: z.string().max(1000).nullable().optional(),
});
export const pipelinePatchSchema = pipelineInputSchema.partial().extend({ interview_dates: z.array(z.string()).optional() });

export async function createPipelineRecord(raw: z.infer<typeof pipelineInputSchema>, db: Sql = sql()) {
  const i = pipelineInputSchema.parse(raw);
  const [r] = await db`insert into pipeline_records (company_id, opportunity_id, job_id, contact_id, role_title, stage, source, score, notes, next_follow_up_at)
    values (${i.company_id}, ${i.opportunity_id ?? null}, ${i.job_id ?? null}, ${i.contact_id ?? null}, ${i.role_title ?? null}, ${i.stage ?? 'identified'}, ${i.source ?? null}, ${i.score ?? null}, ${i.notes ?? null}, ${i.next_follow_up_at ?? null}) returning *`;
  await db`insert into pipeline_events (pipeline_id, type, data) values (${r.id}, 'created', ${db.json({ stage: r.stage } as never)})`;
  return r;
}

export async function createFromOpportunity(opportunityId: string, db: Sql = sql()) {
  const [existing] = await db`select * from pipeline_records where opportunity_id = ${opportunityId} and stage not in ('closed','not_pursuing','rejected')`;
  if (existing) return existing;
  const [o] = await db`select o.*, j.title as job_title, j.source_key from opportunities o left join jobs j on j.id = o.job_id where o.id = ${opportunityId}`;
  if (!o) throw new Error('Opportunity not found');
  const stage = o.recommended_contact_id ? 'contact_identified' : o.status === 'shortlisted' ? 'shortlisted' : 'identified';
  const rec = await createPipelineRecord({ company_id: o.company_id, opportunity_id: o.id, job_id: o.job_id, contact_id: o.recommended_contact_id, role_title: o.job_title ?? o.title, stage, source: o.kind === 'proactive' ? 'Proactive signal' : `Job: ${o.source_key}`, score: o.score }, db);
  await db`update opportunities set status = 'shortlisted' where id = ${opportunityId} and status in ('new','saved')`;
  return rec;
}

export async function updatePipelineRecord(id: string, raw: z.infer<typeof pipelinePatchSchema>, db: Sql = sql()) {
  const p = pipelinePatchSchema.parse(raw);
  const [cur] = await db`select * from pipeline_records where id = ${id}`;
  if (!cur) return null;
  const sets: Record<string, unknown> = {};
  for (const k of ['contact_id', 'role_title', 'source', 'score', 'notes', 'outcome', 'next_follow_up_at'] as const) if (k in p) sets[k] = p[k];
  if (p.interview_dates) sets.interview_dates = p.interview_dates;
  if (p.stage && p.stage !== cur.stage) { sets.stage = p.stage; sets.stage_changed_at = new Date(); }
  if (Object.keys(sets).length) await db`update pipeline_records set ${db(sets as never)} where id = ${id}`;
  if (p.stage && p.stage !== cur.stage) await db`insert into pipeline_events (pipeline_id, type, data) values (${id}, 'stage_change', ${db.json({ from: cur.stage, to: p.stage } as never)})`;
  if (p.interview_dates) await db`insert into pipeline_events (pipeline_id, type, data) values (${id}, 'interview', ${db.json({ dates: p.interview_dates } as never)})`;
  const sameInstant = (a: unknown, b: unknown) => (a ? +new Date(a as string) : null) === (b ? +new Date(b as string) : null);
  if (p.next_follow_up_at !== undefined && !sameInstant(p.next_follow_up_at, cur.next_follow_up_at)) await db`insert into pipeline_events (pipeline_id, type, data) values (${id}, 'follow_up', ${db.json({ at: p.next_follow_up_at } as never)})`;
  if (p.outcome && p.outcome !== cur.outcome) await db`insert into pipeline_events (pipeline_id, type, data) values (${id}, 'outcome', ${db.json({ outcome: p.outcome } as never)})`;
  return (await db`select * from pipeline_records where id = ${id}`)[0];
}

export async function addPipelineNote(id: string, note: string, db: Sql = sql()) {
  await db`insert into pipeline_events (pipeline_id, type, data) values (${id}, 'note', ${db.json({ note } as never)})`;
}

export const deletePipelineRecord = async (id: string, db: Sql = sql()) => (await db`delete from pipeline_records where id = ${id}`).count > 0;

export async function listPipeline(db: Sql = sql()) {
  return db`select p.*, c.name as company_name, c.stage as company_stage, ct.name as contact_name, ct.title as contact_title,
      (select count(*)::int from outreach_messages m where m.company_id = p.company_id and m.status <> 'discarded') as outreach_count
    from pipeline_records p join companies c on c.id = p.company_id left join contacts ct on ct.id = p.contact_id order by p.stage_changed_at desc`;
}

export async function getPipelineRecord(id: string, db: Sql = sql()) {
  const [p] = await db`select p.*, c.name as company_name, ct.name as contact_name, ct.title as contact_title from pipeline_records p join companies c on c.id = p.company_id left join contacts ct on ct.id = p.contact_id where p.id = ${id}`;
  if (!p) return null;
  const events = await db`select * from pipeline_events where pipeline_id = ${id} order by at desc, id desc`;
  const outreach = await db`select id, kind, status, left(body, 200) as preview, created_at from outreach_messages where pipeline_id = ${id} or (opportunity_id = ${p.opportunity_id} and ${p.opportunity_id}::uuid is not null) order by created_at desc`;
  return { ...p, events, outreach };
}

export async function pipelineOverview(db: Sql = sql()) {
  const counts = await db`select stage, count(*)::int as n from pipeline_records group by stage`;
  const byStage = Object.fromEntries(PIPELINE_STAGES.map((s) => [s, counts.find((c) => c.stage === s)?.n ?? 0])) as Record<string, number>;
  const active = ACTIVE_STAGES.reduce((a, s) => a + byStage[s], 0);
  const followUps = await db`select p.id, p.role_title, p.next_follow_up_at, c.name as company_name from pipeline_records p join companies c on c.id = p.company_id where p.next_follow_up_at is not null and p.next_follow_up_at <= now() + interval '3 days' and p.stage = any(${ACTIVE_STAGES as unknown as string[]}) order by p.next_follow_up_at limit 20`;
  const interviews = await db`select p.id, p.role_title, c.name as company_name, d as at from pipeline_records p join companies c on c.id = p.company_id, unnest(p.interview_dates) d where d >= now() order by d limit 10`;
  return { byStage, active, total: counts.reduce((a, c) => a + c.n, 0), followUps, interviews };
}
