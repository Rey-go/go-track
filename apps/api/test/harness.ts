import type { RoleKey } from '@go-track/auth';
import { createDatabase, newId, runMigrations, userRoles, users } from '@go-track/db';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, type JWK } from 'jose';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect } from 'vitest';
import { createApp } from '../src/app.js';
import { EntraTokenVerifier } from '../src/auth/token-verifier.js';
import { ContractValidator } from '../src/common/contract.js';
import { loadConfig, type AppConfig } from '../src/config/config.js';
import type { ChannelAdapter } from '../src/notifications/channels/channel.js';
import type { WhatsAppApi } from '../src/whatsapp/whatsapp.client.js';

export const TENANT_ID = '11111111-1111-4111-8111-111111111111';
export const AUDIENCE = 'api://go-track-test';
export const ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;
export const DOMAIN = 'go-scm.com';
export const BOOTSTRAP_EMAIL = `fundador@${DOMAIN}`;

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://gotrack:gotrack@localhost:5432/gotrack_test';

export interface TestUser {
  id: string;
  oid: string;
  email: string;
  roles: RoleKey[];
  token: string;
}

/**
 * Levanta la API completa contra una base de datos de prueba real y un "Entra ID" local:
 * los tokens se firman con una llave generada aquí y la API los verifica igual que en producción.
 */
export class Harness {
  app!: NestFastifyApplication;
  contract = new ContractValidator();
  private privateKey!: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  private otherKey!: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  private jwk!: JWK;

  async start(
    overrides: Partial<Record<string, string>> = {},
    options: { channels?: ChannelAdapter[]; whatsapp?: WhatsAppApi } = {},
  ): Promise<this> {
    await resetDatabase();

    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    this.privateKey = privateKey;
    this.otherKey = other.privateKey;
    this.jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };

    const config: AppConfig = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL,
      ENTRA_TENANT_ID: TENANT_ID,
      ENTRA_API_AUDIENCE: AUDIENCE,
      ALLOWED_EMAIL_DOMAINS: DOMAIN,
      BOOTSTRAP_SUPER_ADMIN_EMAILS: BOOTSTRAP_EMAIL,
      ...overrides,
    });

    const verifier = new EntraTokenVerifier(config, createLocalJWKSet({ keys: [this.jwk] }));
    this.app = await createApp({
      config,
      tokenVerifier: verifier,
      channels: options.channels,
      whatsapp: options.whatsapp,
    });
    await this.app.init();
    await this.app.getHttpAdapter().getInstance().ready();
    return this;
  }

  async stop(): Promise<void> {
    await this.app?.close();
  }

  /** Firma un token como lo haría Microsoft Entra ID. */
  async token(
    claims: { oid: string; email: string; name?: string } & Record<string, unknown>,
    options: {
      tenantId?: string;
      audience?: string;
      issuer?: string;
      expiresIn?: string;
      foreignKey?: boolean;
    } = {},
  ): Promise<string> {
    const { oid, email, name, ...rest } = claims;
    return new SignJWT({
      oid,
      tid: options.tenantId ?? TENANT_ID,
      preferred_username: email,
      name: name ?? email.split('@')[0],
      ...rest,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(options.issuer ?? ISSUER)
      .setAudience(options.audience ?? AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(options.expiresIn ?? '10m')
      .sign(options.foreignKey ? this.otherKey : this.privateKey);
  }

  /** Crea un usuario activo con roles directamente en la base de datos y devuelve su token. */
  async user(roles: RoleKey[], name = randomUUID().slice(0, 8)): Promise<TestUser> {
    const id = newId();
    const oid = randomUUID();
    const email = `${name}@${DOMAIN}`;
    const handle = createDatabase(DATABASE_URL, { max: 1 });
    try {
      await handle.db
        .insert(users)
        .values({ id, entraOid: oid, email, displayName: name, status: 'active' });
      if (roles.length)
        await handle.db.insert(userRoles).values(roles.map((role) => ({ userId: id, role })));
    } finally {
      await handle.close();
    }
    return { id, oid, email, roles, token: await this.token({ oid, email }) };
  }

  /** Consulta directa a la base de datos de prueba (para verificar efectos internos). */
  async sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
      return (await client.query(text, params)).rows as T[];
    } finally {
      await client.end();
    }
  }

  async request(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) {
    const response = await this.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
      payload: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = response.body;
    return {
      status: response.statusCode,
      headers: response.headers,
      body: text ? (JSON.parse(text) as any) : undefined,
    };
  }

  /** Comprueba que la respuesta cumple el contrato OpenAPI para esa operación. */
  expectContract(
    operationId: string,
    response: { status: number; body: unknown; headers: Record<string, unknown> },
  ) {
    const errors = this.contract.validateResponse(operationId, response.status, response.body);
    expect(errors, `respuesta ${response.status} de ${operationId} fuera del contrato`).toEqual([]);
    if (response.status >= 400) {
      expect(String(response.headers['content-type'])).toContain('application/problem+json');
    }
  }
}

async function resetDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
    );
  } finally {
    await client.end();
  }
  const handle = createDatabase(DATABASE_URL, { max: 1 });
  try {
    await runMigrations(handle.db);
  } finally {
    await handle.close();
  }
}
