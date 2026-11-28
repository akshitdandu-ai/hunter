/** End-to-end on REAL job boards into a scratch database: fetch → dedupe → classify → location → score → opportunities. */
import { createSql, setSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { seedTaxonomy } from '../src/server/services/settings';
import { ensureSourceConfigs } from '../src/server/services/source-registry';
import { createCompany } from '../src/server/services/company';
import { runIngestion } from '../src/server/ingestion/pipeline';
import { listOpportunities } from '../src/server/services/opportunity';

const BOARDS: [string, string, string][] = [
  ['Razorpay', 'greenhouse', 'razorpaysoftwareprivatelimited'], ['Groww', 'greenhouse', 'groww'], ['Druva', 'greenhouse', 'druva'],
  ['CRED', 'lever', 'cred'], ['Meesho', 'lever', 'meesho'], ['Zeta', 'lever', 'zeta'], ['Sarvam AI', 'ashby', 'sarvam'], ['Atlan', 'ashby', 'atlan'],
];
const url = process.env.DATABASE_URL!;
const db = createSql(url); setSql(db);
await migrate(db);
const t = await db`select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
await db.unsafe(`truncate ${t.map((x) => `"${x.tablename}"`).join(', ')} restart identity cascade`);
await seedTaxonomy(); await ensureSourceConfigs(db);
for (const [name, key, slug] of BOARDS) {
  const careers = key === 'greenhouse' ? `https://boards.greenhouse.io/${slug}` : key === 'lever' ? `https://jobs.lever.co/${slug}` : `https://jobs.ashbyhq.com/${slug}`;
  await createCompany({ name, careers_url: careers, hq_city: 'Bengaluru', tracking_status: 'tracking', stage: 'series_b', description: `${name} (live-check company; not curated)` });
}
for (const key of ['greenhouse', 'lever', 'ashby']) {
  const r = await runIngestion(key, { force: true, trigger: 'manual' });
  console.log(`${key}: ${r.status} targets=${r.targets} fetched=${r.fetched} new=${r.inserted} dup=${r.duplicates} invalid=${r.invalid} errors=${r.errors} :: ${r.message}`);
}
const [c] = await db`select count(*)::int total, count(*) filter (where excluded)::int excluded, count(*) filter (where not excluded and duplicate_of is null)::int relevant, count(*) filter (where analysis_source = 'heuristic')::int rules from jobs`;
console.log('\njobs:', c);
const byTier = await db`select role_tier, seniority, count(*)::int n from jobs where not excluded group by 1,2 order by 1 nulls last, 2`;
console.log('relevant by tier/seniority:', byTier.map((r) => `T${r.role_tier ?? '-'}/${r.seniority}:${r.n}`).join(' '));
const loc = await db`select count(*) filter (where 'Bangalore' = any(locations))::int blr, count(*) filter (where locations && array['Mumbai','Gurgaon','Delhi NCR','Hyderabad','Pune','Chennai'])::int other_hubs, count(*) filter (where is_remote)::int remote from jobs where not excluded`;
console.log('relevant job locations:', loc[0]);
const opps = await listOpportunities({ minScore: 0, limit: 15 }, db);
console.log(`\ntop opportunities (${opps.length} shown):`);
for (const o of opps) console.log(`${String(o.score).padStart(3)} ${o.band.padEnd(14)} ${o.company_name.padEnd(10)} ${String(o.job_title).slice(0, 52).padEnd(52)} ${o.location_raw ?? ''}`.slice(0, 150));
const ex = await db`select title, exclusion_reason from jobs where excluded order by random() limit 5`;
console.log('\nsample excluded:'); for (const e of ex) console.log(`  ✗ ${e.title.slice(0, 55).padEnd(55)} ${String(e.exclusion_reason).slice(0, 70)}`);
await db.end();
