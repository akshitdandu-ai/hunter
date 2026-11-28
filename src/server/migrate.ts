import fs from 'node:fs';
import path from 'node:path';
import type { Sql } from './db';

export async function migrate(db: Sql, dir = path.resolve(process.cwd(), 'db/migrations')): Promise<string[]> {
  await db`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const applied = new Set((await db`select name from schema_migrations`).map((r) => r.name as string));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const body = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name) values (${f})`;
    });
    ran.push(f);
  }
  return ran;
}
