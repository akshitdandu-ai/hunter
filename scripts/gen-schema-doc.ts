/**
 * Generates docs/DATABASE_SCHEMA.md from the LIVE database (after migrations), so the doc cannot drift from the schema.
 *   DATABASE_URL=… npx tsx scripts/gen-schema-doc.ts
 */
import fs from 'node:fs';
import { createSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const db = createSql(url);

const GROUPS: [string, string[]][] = [
  ['Settings & taxonomy', ['app_settings', 'categories', 'company_lists']],
  ['Companies', ['companies', 'company_category_links', 'company_list_members', 'company_funding', 'company_sources']],
  ['People', ['contacts']],
  ['Sources & ingestion', ['source_configs', 'ingestion_runs', 'ingestion_logs', 'raw_records']],
  ['Feed, jobs & signals', ['activities', 'activity_sightings', 'jobs', 'job_sightings', 'signals']],
  ['AI', ['ai_analysis']],
  ['Opportunities & scoring', ['opportunities', 'opportunity_signals', 'opportunity_scores']],
  ['Outreach & pipeline (CRM)', ['pipeline_records', 'pipeline_events', 'outreach_messages', 'saved_items']],
  ['Notifications', ['notifications', 'digests']],
  ['Automation', ['job_queue', 'schedules']],
  ['Internal', ['schema_migrations']],
];

try {
  await migrate(db);
  const cols = await db`select table_name, column_name, data_type, udt_name, is_nullable, column_default, is_generated from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`;
  const fks = await db`select tc.table_name, kcu.column_name, ccu.table_name as ref_table, ccu.column_name as ref_col, rc.delete_rule from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name
    join information_schema.referential_constraints rc on rc.constraint_name = tc.constraint_name
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public' order by tc.table_name, kcu.column_name`;
  const idx = await db`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by tablename, indexname`;
  const checks = await db`select conrelid::regclass::text as table_name, pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace order by 1`;
  const counts = await db`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;

  const typeOf = (c: Record<string, string>) => (c.data_type === 'ARRAY' ? `${c.udt_name.replace(/^_/, '')}[]` : c.data_type === 'USER-DEFINED' ? c.udt_name : c.data_type);
  let md = `# Database schema\n\n> **Generated** from the live database by \`scripts/gen-schema-doc.ts\` (run it after adding a migration). Do not edit by hand.\n> PostgreSQL 14+ (Supabase-compatible). ${counts[0].n} tables. Migrations live in \`db/migrations/\` and are applied by \`npm run migrate\` (also run automatically by the worker on start).\n\n`;
  md += `## Design notes\n\n- **uuid primary keys**, \`timestamptz\` everywhere, \`CHECK\` constraints instead of enum types (easy to extend in a migration).\n- **JSONB only where the data is genuinely flexible**: settings values, scoring breakdowns, raw connector payloads, AI outputs, entity extraction. Everything queryable is a column.\n- **Provenance is a first-class concern**: activities/jobs keep the original URL; \`*_sightings\` tables keep every place a duplicate was seen; funding rows carry \`source_url\` and \`verified\`; companies carry \`field_provenance\` (verified vs inferred per field); signals carry the evidence quote and \`origin\` (heuristic / ai / job / manual).\n- **Deduplication**: \`companies\` unique on \`domain\` and \`normalized_name\` (plus trigram matching in code); \`jobs\` unique on \`(source_key, external_id)\` with a \`dedupe_key\` (company + normalised title + location bucket) and \`duplicate_of\`; \`activities\` unique on \`(source_key, external_id)\` with \`canonical_url\`, a title-fingerprint \`dedupe_key\` and \`duplicate_of\`; \`signals\` unique on \`(company_id, signal_type, dedupe_key)\` so the same announcement reported twice is one signal.\n- **Search**: generated \`tsvector\` columns + GIN indexes on companies, jobs, activities, contacts and opportunities; \`pg_trgm\` on company names.\n- **Row-level security is enabled on every table with no policies**, so Supabase's public anon/auth API can read nothing; the app connects as the table owner.\n- **No users table**: this is a single-user app authenticated by an environment-configured password (see ARCHITECTURE.md → Security). Adding multi-user later means adding \`user_id\` columns; nothing here prevents it.\n- Suggested entities from the brief that are intentionally merged: *company leaders* live in \`contacts\` (\`is_leadership\`); *job sources* are \`job_sightings\`; *sources* are code (connectors) + \`source_configs\` for per-deployment config/health.\n\n## Entity relationships\n\n\`\`\`mermaid\nerDiagram\n  companies ||--o{ company_funding : has\n  companies ||--o{ company_sources : "monitored via"\n  companies ||--o{ contacts : employs\n  companies ||--o{ jobs : lists\n  companies ||--o{ activities : "mentioned in"\n  companies ||--o{ signals : "has"\n  companies ||--o{ opportunities : "target of"\n  companies }o--o{ categories : "company_category_links"\n  companies }o--o{ company_lists : "company_list_members"\n  activities ||--o{ activity_sightings : "seen at"\n  activities ||--o{ signals : "evidence for"\n  jobs ||--o{ job_sightings : "seen on"\n  jobs ||--o| opportunities : "scored as"\n  jobs ||--o{ signals : "evidence for"\n  opportunities ||--o{ opportunity_signals : cites\n  signals ||--o{ opportunity_signals : "supports"\n  opportunities ||--o{ opportunity_scores : "history"\n  opportunities ||--o{ outreach_messages : "drafts"\n  opportunities ||--o| pipeline_records : "tracked as"\n  contacts ||--o{ outreach_messages : "addressed to"\n  pipeline_records ||--o{ pipeline_events : "timeline"\n  ingestion_runs ||--o{ ingestion_logs : logs\n  raw_records ||--o{ activities : "source of"\n  digests }o--|| notifications : "sent as"\n\`\`\`\n\n`;
  for (const [title, tables] of GROUPS) {
    md += `## ${title}\n\n`;
    for (const t of tables) {
      const tc = cols.filter((c) => c.table_name === t);
      if (!tc.length) continue;
      md += `### \`${t}\`\n\n| Column | Type | Null | Default / notes |\n|---|---|---|---|\n`;
      for (const c of tc) {
        const fk = fks.find((f) => f.table_name === t && f.column_name === c.column_name);
        const notes = [c.is_generated === 'ALWAYS' ? 'generated' : '', c.column_default && !String(c.column_default).startsWith('nextval') ? `\`${String(c.column_default).replace(/::[a-z ]+/g, '').slice(0, 40)}\`` : '', fk ? `FK → \`${fk.ref_table}.${fk.ref_col}\` (on delete ${String(fk.delete_rule).toLowerCase()})` : ''].filter(Boolean).join(' · ');
        md += `| \`${c.column_name}\` | ${typeOf(c)} | ${c.is_nullable === 'YES' ? '✓' : ''} | ${notes} |\n`;
      }
      const ti = idx.filter((i) => i.tablename === t && !i.indexname.endsWith('_pkey'));
      const tk = checks.filter((c) => c.table_name === t);
      if (ti.length) md += `\n**Indexes / uniqueness:** ${ti.map((i) => `\`${i.indexname}\`${/UNIQUE/.test(i.indexdef) ? ' (unique)' : ''}`).join(', ')}\n`;
      if (tk.length) md += `\n**Constraints:** ${tk.map((c) => `\`${c.def.replace(/\s+/g, ' ').slice(0, 140)}\``).join('; ')}\n`;
      md += '\n';
    }
  }
  fs.mkdirSync('docs', { recursive: true });
  fs.writeFileSync('docs/DATABASE_SCHEMA.md', md);
  console.log(`Wrote docs/DATABASE_SCHEMA.md (${md.length} bytes, ${counts[0].n} tables)`);
} finally { await db.end(); }
