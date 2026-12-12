import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { api, USERS } from './helpers';

/** Carga los datos de demostración una sola vez (si la base ya los tiene, no hace nada). */
export default async function globalSetup() {
  const clients = await api<{ data: { code: string }[] }>(USERS.admin, 'GET', '/clients?limit=100');
  if (clients.data.some((c) => c.code === 'ANDES')) return;
  const seed = fileURLToPath(new URL('../../api/scripts/seed-demo.mjs', import.meta.url));
  execFileSync(process.execPath, [seed], { stdio: 'inherit' });
}
