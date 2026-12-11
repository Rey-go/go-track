import { z } from 'zod';

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.1.0'),

  DATABASE_URL: z.string().url(),
  /** Aplicar migraciones pendientes al arrancar. */
  MIGRATE_ON_START: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /** Tenant de Microsoft Entra ID de Go. Solo se aceptan tokens de este tenant. */
  ENTRA_TENANT_ID: z.string().uuid(),
  /** Audiencias aceptadas para el token: el Application ID URI y/o el client id de la API. */
  ENTRA_API_AUDIENCE: list.pipe(z.array(z.string()).min(1)),
  /** Opcional: sobrescribe el emisor esperado (por defecto, el emisor v2.0 del tenant). */
  ENTRA_ISSUER: z.string().url().optional(),
  /** Opcional: sobrescribe la URL de las llaves públicas (por defecto, las del tenant). */
  ENTRA_JWKS_URI: z.string().url().optional(),

  /** Dominios de correo que se pueden invitar, por ejemplo: go-scm.com */
  ALLOWED_EMAIL_DOMAINS: list.pipe(z.array(z.string()).min(1)),
  /**
   * Correos que se convierten en Super Admin en su primer inicio de sesión.
   * Solo para poner en marcha la plataforma; después se gestiona desde la API.
   */
  BOOTSTRAP_SUPER_ADMIN_EMAILS: list,

  /** Orígenes permitidos para CORS. Vacío: solo mismo origen. */
  CORS_ORIGINS: list,
});

export type AppConfig = z.infer<typeof schema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuración inválida:\n${issues.join('\n')}`);
  }
  const config = parsed.data;
  return {
    ...config,
    ALLOWED_EMAIL_DOMAINS: config.ALLOWED_EMAIL_DOMAINS.map((d) => d.toLowerCase()),
    BOOTSTRAP_SUPER_ADMIN_EMAILS: config.BOOTSTRAP_SUPER_ADMIN_EMAILS.map((e) => e.toLowerCase()),
  };
}
