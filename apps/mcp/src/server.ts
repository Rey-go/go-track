import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createGoTrackClient, GoTrackError, unwrap } from '@go-track/sdk';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { McpConfig } from './config.js';
import { registerTools } from './tools.js';

export { loadMcpConfig, type McpConfig } from './config.js';

const SERVER_INFO = { name: 'go-track', version: '0.1.0' };
const VALIDATION_TTL_MS = 60_000;
const MAX_BODY = 1024 * 1024;

const INSTRUCTIONS = `go-track es la plataforma de Go-SCM para tickets, proyectos, horas, SLA y pagos.
Actúas con los permisos de la persona: si algo no aparece, es porque no puede verlo.
Los tickets se identifican por su código (GT-1042). Para registrar horas usa log_time; quedan en
borrador hasta que la persona las envía a aprobar. Responde en español.`;

/**
 * Servidor MCP de go-track sobre HTTP Streamable (sin estado). Cada pedido trae el token de
 * Entra ID de la persona; se valida contra la API y las herramientas llaman a la API con él.
 */
export function createMcpHttpServer(config: McpConfig, fetchImpl: typeof fetch = fetch): Server {
  const validated = new Map<string, number>();
  const resourceMetadataUrl = new URL(
    '/.well-known/oauth-protected-resource' + new URL(config.MCP_PUBLIC_URL).pathname,
    config.MCP_PUBLIC_URL,
  ).toString();

  const metadata = {
    resource: config.MCP_PUBLIC_URL,
    authorization_servers: [`https://login.microsoftonline.com/${config.ENTRA_TENANT_ID}/v2.0`],
    scopes_supported: [config.ENTRA_API_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'go-track',
    resource_documentation: `${config.APP_URL}/ayuda/mcp`,
  };

  const unauthorized = (res: ServerResponse, error = 'invalid_token') => {
    res.writeHead(401, {
      'content-type': 'application/json',
      'www-authenticate': `Bearer error="${error}", resource_metadata="${resourceMetadataUrl}", scope="${config.ENTRA_API_SCOPE}"`,
    });
    res.end(JSON.stringify({ error, error_description: 'Se requiere un token de Entra ID de Go' }));
  };

  /** El token es válido si la API lo acepta (firma, tenant, audiencia y acceso habilitado). */
  const validate = async (token: string): Promise<boolean> => {
    const key = createHash('sha256').update(token).digest('hex');
    const until = validated.get(key);
    if (until && until > Date.now()) return true;
    try {
      await unwrap(
        createGoTrackClient({ baseUrl: config.API_URL, token, fetch: fetchImpl }).GET('/me'),
      );
    } catch (error) {
      if (error instanceof GoTrackError && (error.status === 401 || error.status === 403))
        return false;
      throw error;
    }
    validated.set(key, Date.now() + VALIDATION_TTL_MS);
    if (validated.size > 10_000) validated.clear();
    return true;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const mcpPath = new URL(config.MCP_PUBLIC_URL).pathname;

    if (req.method === 'GET' && url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=3600' });
      res.end(JSON.stringify(metadata));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (url.pathname !== mcpPath) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const header = req.headers.authorization ?? '';
    const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
    if (!token) return unauthorized(res, 'invalid_request');
    if (!(await validate(token))) return unauthorized(res);

    if (req.method !== 'POST') {
      // Modo sin estado: no hay flujo SSE independiente ni sesiones que cerrar.
      res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'method_not_allowed' }));
      return;
    }

    const body = await readJson(req);
    if (body === undefined) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_json' }));
      return;
    }

    const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
    registerTools(server, {
      api: createGoTrackClient({ baseUrl: config.API_URL, token, fetch: fetchImpl }),
      appUrl: config.APP_URL.replace(/\/$/, ''),
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'upstream_error', error_description: String(error) }));
      } else {
        res.end();
      }
    });
  });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}
