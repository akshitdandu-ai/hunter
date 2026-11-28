import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_URL, db, useTestDb } from './setup';
import { enqueue } from '@/server/services/queue';
import { schedulerStatus } from '@/server/services/scheduler';

useTestDb();

let proc: ChildProcess | undefined;
let output = '';
afterEach(async () => { if (proc && proc.exitCode === null) { proc.kill('SIGKILL'); } proc = undefined; });

const freePort = () => new Promise<number>((res) => { const s = net.createServer().listen(0, () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
async function until<T>(fn: () => Promise<T | false | undefined | null>, ms = 25_000, every = 300): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v as T; if (Date.now() - t0 > ms) throw new Error(`timed out waiting (worker output so far:\n${output.slice(-1500)})`); await new Promise((r) => setTimeout(r, every)); }
}

describe('worker process (real child process, real database)', () => {
  it('boots, heartbeats, serves /health, schedules and consumes jobs, and shuts down cleanly on SIGTERM', async () => {
    // Keep external traffic out of the test: every collection source is disabled; only DB-local jobs run.
    await db`update source_configs set enabled = false`;
    await enqueue('maintenance', {}, { dedupeKey: 'w-maint' });
    await enqueue('recalc', {}, { dedupeKey: 'w-recalc' });
    const port = await freePort();
    output = '';
    proc = spawn(process.execPath, ['--import', 'tsx', 'worker/index.ts'], { env: { ...process.env, DATABASE_URL: TEST_URL, AI_PROVIDER: 'heuristic', PORT: String(port), WORKER_CONCURRENCY: '2', LOG_LEVEL: 'info' }, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout!.on('data', (d) => (output += d)); proc.stderr!.on('data', (d) => (output += d));

    // 1. consumed the queued jobs
    await until(async () => ((await db`select count(*)::int as n from job_queue where status = 'done'`)[0].n >= 2 ? true : false));
    // 2. heartbeat written, and the app-side status reports it as alive
    const hb = await until(async () => (await db`select value from app_settings where key = 'worker_heartbeat'`)[0]?.value);
    expect(hb.pid).toBe(proc.pid);
    const st = await schedulerStatus();
    expect(st.worker.alive).toBe(true);
    expect(st.worker.note).toMatch(/running/i);
    // 3. scheduler tick created every schedule row with a next run
    const sched = await until(async () => { const r = await db`select key, next_run_at from schedules`; return r.length === 7 && r.every((x) => x.next_run_at) ? r : false; });
    expect(sched.map((r) => r.key).sort()).toEqual(['activity', 'digest', 'discovery', 'jobs', 'maintenance', 'news', 'recalc']);
    // 4. health port answers
    const health = await (await fetch(`http://127.0.0.1:${port}/`)).json();
    expect(health).toMatchObject({ ok: true });
    // 5. migrations were applied by the worker itself (idempotent) and there are no failures
    expect((await db`select count(*)::int as n from job_queue where status in ('dead')`)[0].n).toBe(0);
    // 6. graceful shutdown
    const exited = new Promise<number | null>((r) => proc!.on('exit', (code) => r(code)));
    proc.kill('SIGTERM');
    expect(await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20_000))])).toBe(0);
    expect((await db`select count(*)::int as n from job_queue where status = 'running'`)[0].n).toBe(0);
  }, 90_000);

  it('a worker that stops sending heartbeats is reported as NOT running', async () => {
    await db`insert into app_settings (key, value) values ('worker_heartbeat', ${db.json({ at: new Date(Date.now() - 10 * 60_000).toISOString(), host: 'old' } as never)}) on conflict (key) do update set value = excluded.value`;
    const st = await schedulerStatus();
    expect(st.worker.alive).toBe(false);
    expect(st.worker.note).toMatch(/NOT running/);
  });
});
