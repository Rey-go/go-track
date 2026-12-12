// "Entra ID" local para desarrollo: firma tokens de acceso que la API acepta igual que los reales.
//
//   node apps/api/scripts/dev-auth.mjs            → sirve las llaves en http://localhost:3999
//   GET http://localhost:3999/token?email=ana@go-scm.com&name=Ana  → token de acceso
//
// La API debe arrancar con ENTRA_JWKS_URI=http://localhost:3999/jwks.json (ver docs/DESARROLLO.md).
// Solo para desarrollo local: escucha únicamente en 127.0.0.1 y nunca debe usarse en producción.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, importJWK, SignJWT } from 'jose';

const PORT = Number(process.env.DEV_AUTH_PORT ?? 3999);
const TENANT_ID = process.env.ENTRA_TENANT_ID ?? '00000000-0000-0000-0000-000000000000';
const AUDIENCE = (process.env.ENTRA_API_AUDIENCE ?? 'api://go-track').split(',')[0].trim();
const ISSUER = process.env.ENTRA_ISSUER ?? `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;
const KEY_FILE = new URL('../../../.dev-auth/key.json', import.meta.url);

async function loadKey() {
  if (existsSync(KEY_FILE)) {
    const jwk = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
    return { privateKey: await importJWK(jwk.private, 'RS256'), publicJwk: jwk.public };
  }
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid: 'dev-key', alg: 'RS256', use: 'sig' };
  mkdirSync(new URL('.', KEY_FILE), { recursive: true });
  writeFileSync(
    KEY_FILE,
    JSON.stringify({ private: await exportJWK(privateKey), public: publicJwk }),
  );
  return { privateKey, publicJwk };
}

/** El mismo correo siempre da el mismo oid, como en Entra. */
function oidFor(email) {
  const h = createHash('sha256').update(email.toLowerCase()).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const { privateKey, publicJwk } = await loadKey();

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname === '/jwks.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ keys: [publicJwk] }));
  }
  if (url.pathname === '/token') {
    const email = url.searchParams.get('email');
    if (!email) {
      res.writeHead(400);
      return res.end('Falta ?email=');
    }
    const token = await new SignJWT({
      oid: oidFor(email),
      tid: TENANT_ID,
      preferred_username: email,
      name: url.searchParams.get('name') ?? email.split('@')[0],
      scp: 'access_as_user',
    })
      .setProtectedHeader({ alg: 'RS256', kid: publicJwk.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('12h')
      .sign(privateKey);
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end(token);
  }
  res.writeHead(404);
  res.end();
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Entra local en http://localhost:${PORT} (jwks.json, token?email=)`);
});
