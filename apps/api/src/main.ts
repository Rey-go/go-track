import { createDatabase, runMigrations } from '@go-track/db';
import { createApp } from './app.js';
import { loadConfig } from './config/config.js';

const config = loadConfig();

if (config.MIGRATE_ON_START) {
  const handle = createDatabase(config.DATABASE_URL, { max: 1 });
  try {
    await runMigrations(handle.db);
  } finally {
    await handle.close();
  }
}

const app = await createApp({ config });
await app.listen({ port: config.PORT, host: config.HOST });
