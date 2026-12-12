import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3002),
  HOST: z.string().default('0.0.0.0'),
  /** URL de la API de go-track, por ejemplo https://track.go-scm.com/api/v1 */
  API_URL: z.string().url().default('http://localhost:3000/api/v1'),
  /** URL pública de este servidor MCP (el "resource" de OAuth), por ejemplo https://track.go-scm.com/mcp */
  MCP_PUBLIC_URL: z.string().url().default('http://localhost:3002/mcp'),
  /** URL de la app web, para los enlaces que devuelven las herramientas. */
  APP_URL: z.string().url().default('http://localhost:3001'),
  ENTRA_TENANT_ID: z.string().uuid(),
  /** Scope que el cliente MCP debe pedir a Entra, por ejemplo api://go-track/access_as_user */
  ENTRA_API_SCOPE: z.string().default('api://go-track/access_as_user'),
});

export type McpConfig = z.infer<typeof schema>;

export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuración inválida:\n${issues.join('\n')}`);
  }
  return parsed.data;
}
