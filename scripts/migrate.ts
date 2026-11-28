import { createSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const db = createSql(url);
try {
  const ran = await migrate(db);
  console.log(ran.length ? `Applied: ${ran.join(', ')}` : 'Database is up to date.');
} catch (e) {
  console.error('Migration failed:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.end();
}
