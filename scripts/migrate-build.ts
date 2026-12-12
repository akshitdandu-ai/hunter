/**
 * Runs at deploy time (`vercel-build`): applies pending migrations and seeds editable defaults when a database is configured.
 * With no database configured it does nothing and the build continues (the app then reports "not configured" instead of crashing).
 * Migrations are idempotent and additive; seeding creates only categories/lists/source configs, never companies or data.
 */
import { env } from '../src/server/env';
import { createSql, setSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { seedTaxonomy } from '../src/server/services/settings';
import { ensureSourceConfigs } from '../src/server/services/source-registry';

const url = env.databaseUrl;
if (!url) { console.log('[migrate-build] No DATABASE_URL / POSTGRES_URL set — skipping migrations.'); process.exit(0); }
const db = createSql(url);
setSql(db);
try {
  const ran = await migrate(db);
  await seedTaxonomy(); await ensureSourceConfigs(db);
  console.log(ran.length ? `[migrate-build] Applied: ${ran.join(', ')}` : '[migrate-build] Database already up to date.');
} catch (e) {
  // Fail the deploy loudly: shipping an app whose schema is wrong is worse than a failed build.
  console.error('[migrate-build] Migration failed:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally { await db.end({ timeout: 5 }); }
