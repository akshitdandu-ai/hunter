/** Runs the real funding-news pipeline against live feeds into a scratch database and prints the review queue (no AI key needed). */
import { createSql, setSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { seedTaxonomy } from '../src/server/services/settings';
import { ensureSourceConfigs } from '../src/server/services/source-registry';
import { runIngestion } from '../src/server/ingestion/pipeline';
import { listReviewQueue } from '../src/server/services/discovery';

const url = process.env.DATABASE_URL!;
const db = createSql(url); setSql(db);
await migrate(db);
const t = await db`select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
await db.unsafe(`truncate ${t.map((x) => `"${x.tablename}"`).join(', ')} restart identity cascade`);
await seedTaxonomy(); await ensureSourceConfigs(db);
for (const k of process.argv.slice(2).length ? process.argv.slice(2) : ['funding_rss']) {
  const r = await runIngestion(k, { force: true, trigger: 'manual' });
  console.log(`${k}: ${r.status} fetched=${r.fetched} new=${r.inserted} dup=${r.duplicates} analysed=${r.analyzedActivities} :: ${r.message}`);
}
const acts = await db`select count(*)::int n, count(*) filter (where company_id is not null)::int matched, count(*) filter (where signal_type is not null)::int with_signal from activities where duplicate_of is null`;
console.log('activities', acts[0]);
const q = await listReviewQueue();
console.log(`\nreview queue: ${q.length} discovered companies`);
for (const c of q.slice(0, 25)) {
  const f = c.funding[0];
  console.log(`- ${c.name.padEnd(28)} fit=${String(c.fit_score).padStart(3)} rec=${(c.recommended_tracking ?? '').padEnd(9)} ${f ? `${f.round} ${f.amount_text ?? ''}`.trim() : 'no funding parsed'} | ${(c.discovery_reason ?? '').slice(0, 85)}`);
}
await db.end();
