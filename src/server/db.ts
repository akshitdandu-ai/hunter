import postgres from 'postgres';
import { env } from './env';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

const globalForDb = globalThis as unknown as { __gtmSql?: Sql; __gtmSqlUrl?: string };

function make(url: string): Sql {
  const local = /localhost|127\.0\.0\.1|\[::1\]/.test(url);
  return postgres(url, {
    ssl: local ? false : 'require',
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false, // works through Supabase's transaction pooler (pgbouncer)
    onnotice: () => {},
    transform: { undefined: null },
  });
}

/** Lazily-created shared pool. Tests can call `setSql` to point services at the test database. */
export function sql(): Sql {
  const url = env.databaseUrl;
  if (!globalForDb.__gtmSql || globalForDb.__gtmSqlUrl !== url) {
    if (!url) throw new Error('DATABASE_URL is not set');
    globalForDb.__gtmSql = make(url);
    globalForDb.__gtmSqlUrl = url;
  }
  return globalForDb.__gtmSql;
}

export function setSql(s: Sql) { globalForDb.__gtmSql = s; globalForDb.__gtmSqlUrl = env.databaseUrl; }
export function createSql(url: string) { return make(url); }
export async function closeSql() { if (globalForDb.__gtmSql) { await globalForDb.__gtmSql.end({ timeout: 5 }); globalForDb.__gtmSql = undefined; } }
