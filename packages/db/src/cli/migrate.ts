import { createDatabase, runMigrations } from '../index.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Falta la variable DATABASE_URL');
  process.exit(1);
}

const handle = createDatabase(url, { max: 1 });
try {
  await runMigrations(handle.db);
  console.log('Migraciones aplicadas');
} finally {
  await handle.close();
}
