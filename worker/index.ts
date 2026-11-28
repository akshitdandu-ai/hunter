/**
 * GTM Radar background worker — a long-running Node process (NOT a serverless function).
 *  • runs migrations + seeds editable defaults on start
 *  • every 30s: scheduler tick (enqueue whatever is due)
 *  • continuously: claims queue jobs from Postgres (SKIP LOCKED) and runs them with retry/backoff
 *  • heartbeats to the DB so the app can show whether scheduled collection is really running
 * Deploy on any host that keeps a process alive (Render/Railway/Fly/VM). See docs/DEPLOYMENT.md.
 */
import os from 'node:os';
import http from 'node:http';
import { createSql, setSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { createLogger } from '../src/server/lib/logger';
import { heartbeat, processOne, tick } from '../src/server/services/scheduler';
import { recoverStale } from '../src/server/services/queue';
import { ensureSourceConfigs } from '../src/server/services/source-registry';
import { seedTaxonomy } from '../src/server/services/settings';

const log = createLogger('worker');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }

const db = createSql(url);
setSql(db);
const workerId = `${os.hostname()}:${process.pid}`;
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);
let stopping = false;
let processed = 0;
let active = 0;

async function loop(n: number) {
  while (!stopping) {
    let did = false;
    try {
      const r = await processOne(`${workerId}#${n}`, db);
      if (r) { did = true; processed++; }
    } catch (e) { log.error('queue loop error', { error: e instanceof Error ? e.message : String(e) }); }
    if (!did) await new Promise((r) => setTimeout(r, 2000));
  }
}

async function main() {
  const ran = await migrate(db);
  if (ran.length) log.info('migrations applied', { ran });
  await seedTaxonomy();
  await ensureSourceConfigs(db);
  log.info('worker started', { workerId, concurrency: CONCURRENCY });

  const beat = async () => { try { await heartbeat({ pid: process.pid, host: os.hostname(), processed, active, version: process.env.npm_package_version ?? '0.1.0' }); } catch (e) { log.warn('heartbeat failed', { error: e instanceof Error ? e.message : String(e) }); } };
  await beat();
  const timers = [
    setInterval(async () => { try { await tick(new Date(), db); } catch (e) { log.error('tick failed', { error: e instanceof Error ? e.message : String(e) }); } }, 30_000),
    setInterval(beat, 30_000),
    setInterval(async () => { try { await recoverStale(20, db); } catch { /* next pass */ } }, 5 * 60_000),
  ];
  await tick(new Date(), db);
  const loops = Array.from({ length: CONCURRENCY }, (_, i) => loop(i));

  if (process.env.PORT) {
    http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, workerId, processed })); }).listen(Number(process.env.PORT));
  }

  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true; log.info(`${sig} received, finishing current jobs`);
    timers.forEach(clearInterval);
    await Promise.race([Promise.all(loops), new Promise((r) => setTimeout(r, 60_000))]);
    await db.end({ timeout: 5 });
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e) => { log.error('worker crashed', { error: e instanceof Error ? e.stack : String(e) }); process.exit(1); });
