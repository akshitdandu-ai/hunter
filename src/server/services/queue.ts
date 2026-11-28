import { sql, type Sql } from '../db';

export interface QueueJob { id: number; queue: string; payload: Record<string, any>; attempts: number; max_attempts: number }

export async function enqueue(queue: string, payload: Record<string, unknown> = {}, opts: { dedupeKey?: string; runAt?: Date; maxAttempts?: number } = {}, db: Sql = sql()): Promise<number | null> {
  const [r] = await db`insert into job_queue (queue, payload, dedupe_key, run_at, max_attempts) values (${queue}, ${db.json(payload as never)}, ${opts.dedupeKey ?? null}, ${opts.runAt ?? new Date()}, ${opts.maxAttempts ?? 4})
    on conflict (dedupe_key) where dedupe_key is not null and status in ('queued','running') do nothing returning id`;
  return r?.id ?? null;
}

/** Atomically claims the next due job (SKIP LOCKED makes this safe with several workers). */
export async function claimNext(workerId: string, db: Sql = sql()): Promise<QueueJob | null> {
  const [r] = await db`update job_queue set status = 'running', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1
    where id = (select id from job_queue where status = 'queued' and run_at <= now() order by run_at, id for update skip locked limit 1)
    returning id, queue, payload, attempts, max_attempts`;
  return (r as QueueJob) ?? null;
}

export async function complete(id: number, db: Sql = sql()) {
  await db`update job_queue set status = 'done', finished_at = now(), locked_at = null, last_error = null where id = ${id}`;
}

/** Retry with exponential backoff (30s, 60s, 120s…); after max attempts the job is parked as 'dead' (visible in the UI). */
export async function fail(job: QueueJob, error: string, db: Sql = sql()) {
  if (job.attempts >= job.max_attempts) {
    await db`update job_queue set status = 'dead', finished_at = now(), last_error = ${error.slice(0, 1000)} where id = ${job.id}`;
    return 'dead' as const;
  }
  const delaySec = 30 * 2 ** (job.attempts - 1);
  await db`update job_queue set status = 'queued', run_at = ${new Date(Date.now() + delaySec * 1000)}, locked_at = null, locked_by = null, last_error = ${error.slice(0, 1000)} where id = ${job.id}`;
  return 'retry' as const;
}

/** Jobs stuck in 'running' (worker crashed) go back to the queue. */
export async function recoverStale(olderThanMinutes = 20, db: Sql = sql()) {
  const r = await db`update job_queue set status = 'queued', locked_at = null, locked_by = null, last_error = coalesce(last_error, 'recovered after worker stopped')
    where status = 'running' and locked_at < now() - make_interval(mins => ${olderThanMinutes})`;
  return r.count;
}

export async function queueStats(db: Sql = sql()) {
  const rows = await db`select status, count(*)::int as n from job_queue where created_at > now() - interval '7 days' group by status`;
  const dead = await db`select id, queue, payload, last_error, finished_at from job_queue where status = 'dead' order by finished_at desc limit 10`;
  return { counts: Object.fromEntries(rows.map((r) => [r.status, r.n])) as Record<string, number>, dead };
}
