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

  /** URL pública de la app, para los enlaces de las notificaciones. */
  APP_URL: z.string().url().default('http://localhost:3001'),

  /** Web Push (VAPID). Sin llaves, el canal push queda desactivado. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:soporte@go-scm.com'),

  /**
   * Microsoft Graph con permisos de aplicación (correo y Teams). Usa el mismo tenant de Entra.
   * Sin credenciales, correo y Teams quedan desactivados.
   */
  GRAPH_CLIENT_ID: z.string().optional(),
  GRAPH_CLIENT_SECRET: z.string().optional(),
  /** Buzón desde el que sale el correo, por ejemplo go-track@go-scm.com */
  MAIL_SENDER: z.string().email().optional(),
  /** Avisos en el feed de actividad de Teams: requiere la app de go-track instalada en Teams. */
  TEAMS_NOTIFICATIONS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /** WhatsApp Business Cloud API. Sin token, el canal queda desactivado. */
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  /** Número de WhatsApp de Go como lo ve la gente, por ejemplo +56 9 1234 5678. */
  WHATSAPP_DISPLAY_NUMBER: z.string().optional(),
  /** Plantilla aprobada por Meta para los avisos, con 2 parámetros: título y detalle. */
  WHATSAPP_TEMPLATE: z.string().default('go_track_aviso'),
  WHATSAPP_TEMPLATE_LANG: z.string().default('es'),
  /** Token que Meta envía al verificar el webhook. */
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  /** Secreto de la app de Meta, para validar la firma de cada webhook. */
  WHATSAPP_APP_SECRET: z.string().optional(),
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
