import { afterAll, beforeAll, beforeEach } from 'vitest';
import { closeSql, createSql, setSql } from '@/server/db';
import { migrate } from '@/server/migrate';
import { invalidateSettingsCache, seedTaxonomy } from '@/server/services/settings';
import { ensureSourceConfigs } from '@/server/services/source-registry';

export const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/gtm_radar_test';
export let db: ReturnType<typeof createSql>;

/** Registers hooks that give each test a clean, migrated database. */
export function useTestDb() {
  beforeAll(async () => {
    // Tests must never touch the real network: only loopback (local mock servers) is allowed; everything else fails fast.
    const realFetch = (globalThis as { __realFetch?: typeof fetch }).__realFetch ?? globalThis.fetch;
    (globalThis as { __realFetch?: typeof fetch }).__realFetch = realFetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input instanceof Request ? input.url : input);
      if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u)) return Promise.reject(new Error(`network disabled in tests: ${u}`));
      return realFetch(input, init);
    }) as typeof fetch;
    process.env.DATABASE_URL = TEST_URL;
    process.env.AI_PROVIDER = 'heuristic';
    db = createSql(TEST_URL);
    setSql(db);
    await migrate(db);
  });
  beforeEach(async () => {
    const tables = await db`select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
    await db.unsafe(`truncate ${tables.map((t) => `"${t.tablename}"`).join(', ')} restart identity cascade`);
    invalidateSettingsCache();
    await seedTaxonomy();
    await ensureSourceConfigs(db);
  });
  afterAll(async () => { await closeSql(); });
}

export type Route = (url: string) => { status?: number; body?: unknown; text?: string } | undefined;
export function fakeHttp(route: Route, calls: string[] = []) {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    const r = route(url);
    if (!r) return new Response('not found', { status: 404 });
    return new Response(r.text ?? JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return import('@/server/connectors/http').then((m) => m.createHttpClient({ fetchImpl, sleep: async () => {}, minIntervalMs: 0, retries: 1 }));
}
