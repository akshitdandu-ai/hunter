import { createSql, setSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { ensureSourceConfigs } from '../src/server/services/source-registry';
import { seedTaxonomy } from '../src/server/services/settings';
import { removeDemo, seedDemo } from '../src/server/demo';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const db = createSql(url);
setSql(db);
try {
  await migrate(db);
  await seedTaxonomy();
  await ensureSourceConfigs(db);
  if (process.argv.includes('--demo')) { await removeDemo(db); console.log('Demo data:', await seedDemo(db), '(fictional, labelled "(Demo)"; remove in Settings or with --remove-demo)'); }
  else if (process.argv.includes('--remove-demo')) console.log(await removeDemo(db));
  else console.log('Seeded editable defaults (categories, lists, source configs). No companies, jobs or activity were created.');
} finally { await db.end(); }
