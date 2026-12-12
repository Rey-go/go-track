import { createMcpHttpServer, loadMcpConfig } from '@go-track/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ProjectFixture, projectFixture } from './fixtures.js';
import { Harness, TENANT_ID } from './harness.js';

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

/** Prueba de punta a punta: API real, servidor MCP real y el cliente MCP oficial. */
describe('servidor MCP', () => {
  const h = new Harness();
  let f: ProjectFixture;
  let mcp: Server;
  let mcpUrl: string;
  const clients: Client[] = [];

  const connect = async (token: string) => {
    const client = new Client({ name: 'prueba', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    clients.push(client);
    return client;
  };

  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    const text = result.content[0]?.text ?? '';
    const json = text.slice(text.indexOf(text.match(/[[{]/)?.[0] ?? ''));
    let data: any;
    try {
      data = JSON.parse(json);
    } catch {
      data = undefined;
    }
    return { isError: !!result.isError, text, data };
  };

  beforeAll(async () => {
    await h.start();
    f = await projectFixture(h, 'mcp');
    await h.app.listen({ port: 0, host: '127.0.0.1' });
    const apiPort = (h.app.getHttpServer().address() as AddressInfo).port;

    mcp = createMcpHttpServer(
      loadMcpConfig({
        ENTRA_TENANT_ID: TENANT_ID,
        API_URL: `http://127.0.0.1:${apiPort}/api/v1`,
        MCP_PUBLIC_URL: 'https://track.go-scm.com/mcp',
        APP_URL: 'https://track.go-scm.com',
      }),
    );
    await new Promise<void>((resolve) => mcp.listen(0, '127.0.0.1', resolve));
    mcpUrl = `http://127.0.0.1:${(mcp.address() as AddressInfo).port}/mcp`;
  });
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close()));
    await new Promise((resolve) => mcp?.close(resolve));
    await h.stop();
  });

  describe('autenticación OAuth', () => {
    it('sin token responde 401 e indica dónde obtenerlo', async () => {
      const res = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain(
        'resource_metadata="https://track.go-scm.com/.well-known/oauth-protected-resource/mcp"',
      );

      const meta = await fetch(
        mcpUrl.replace('/mcp', '/.well-known/oauth-protected-resource/mcp'),
      ).then((r) => r.json());
      expect(meta).toMatchObject({
        resource: 'https://track.go-scm.com/mcp',
        authorization_servers: [`https://login.microsoftonline.com/${TENANT_ID}/v2.0`],
        scopes_supported: ['api://go-track/access_as_user'],
      });
    });

    it('rechaza tokens que la API no acepta', async () => {
      const forged = await h.token({ oid: f.pm.oid, email: f.pm.email }, { foreignKey: true });
      const res = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${forged}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(res.status).toBe(401);
    });

    it('expone las herramientas de go-track', async () => {
      const client = await connect(f.consultant.token);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        [
          'add_comment',
          'create_ticket',
          'get_ticket',
          'hours_report',
          'list_projects',
          'log_time',
          'my_work',
          'project_status',
          'search_tickets',
          'sla_at_risk',
          'update_ticket',
        ].sort(),
      );
      const search = tools.find((t) => t.name === 'search_tickets')!;
      expect(search.annotations?.readOnlyHint).toBe(true);
    });
  });

  describe('herramientas con los permisos de cada persona', () => {
    let code: string;

    it('crear, asignar y ver un ticket', async () => {
      const customer = await connect(f.customer.token);
      const created = await call(customer, 'create_ticket', {
        projectId: f.projectId,
        type: 'incident',
        priority: 'P3',
        title: 'El plan de demanda no publica',
        description: 'Desde ayer el job falla',
      });
      expect(created.isError).toBe(false);
      expect(created.text).toMatch(/^Ticket GT-\d+ creado\./);
      code = created.data.code;
      expect(created.data.url).toBe(`https://track.go-scm.com/tickets/${code}`);

      const pm = await connect(f.pm.token);
      const assigned = await call(pm, 'update_ticket', {
        ticket: code,
        assignee: f.consultant.id,
        priority: 'P2',
      });
      expect(assigned.isError).toBe(false);
      expect(assigned.data).toMatchObject({ assigneeId: f.consultant.id, priority: 'P2' });

      const consultant = await connect(f.consultant.token);
      const detail = await call(consultant, 'get_ticket', { ticket: code });
      expect(detail.data).toMatchObject({
        code,
        description: 'Desde ayer el job falla',
        comments: [],
      });
    });

    it('lo que la API prohíbe, el MCP también', async () => {
      const consultant = await connect(f.consultant.token);
      const assign = await call(consultant, 'update_ticket', { ticket: code, assignee: 'me' });
      expect(assign.isError).toBe(true);
      expect(assign.text).toContain('Error 403');

      const outsider = await connect(f.outsider.token);
      const hidden = await call(outsider, 'get_ticket', { ticket: code });
      expect(hidden.isError).toBe(true);
      expect(hidden.text).toContain('Error 404');
      const search = await call(outsider, 'search_tickets', { q: 'plan de demanda' });
      expect(search.data).toEqual([]);
    });

    it('comentar, cargar horas y ver el trabajo pendiente', async () => {
      const consultant = await connect(f.consultant.token);
      const comment = await call(consultant, 'add_comment', {
        ticket: code,
        body: 'Revisando el job',
        internal: true,
      });
      expect(comment.data).toMatchObject({ visibility: 'internal' });

      const logged = await call(consultant, 'log_time', {
        ticket: code,
        hours: 1.5,
        date: '2026-03-03',
        description: 'Análisis del job',
      });
      expect(logged.isError).toBe(false);
      expect(logged.data).toMatchObject({ minutes: 90, status: 'draft' });

      const work = await call(consultant, 'my_work');
      expect(work.data.tickets.map((t: { code: string }) => t.code)).toContain(code);
      expect(work.data.time.draftMinutes).toBe(90);

      const search = await call(consultant, 'search_tickets', { assignee: 'me' });
      expect(search.data.map((t: { code: string }) => t.code)).toEqual([code]);
    });

    it('estado del proyecto: la rentabilidad solo para quien puede verla', async () => {
      const pm = await connect(f.pm.token);
      const status = await call(pm, 'project_status', { projectId: f.projectId });
      expect(status.data.project.code).toBe('MCP-P1');
      expect(status.data.tickets.open).toBe(1);
      expect(status.data.financials).toBeNull();

      const finance = await connect(f.finance.token);
      const withMoney = await call(finance, 'project_status', { projectId: f.projectId });
      expect(withMoney.data.financials).toMatchObject({ currency: 'USD' });
    });

    it('informes y SLA en riesgo', async () => {
      const pm = await connect(f.pm.token);
      const hours = await call(pm, 'hours_report', {
        from: '2026-03-01',
        to: '2026-03-31',
        groupBy: 'user',
      });
      expect(hours.data.totals.totalMinutes).toBe(90);
      const risk = await call(pm, 'sla_at_risk', { projectId: f.projectId });
      expect(risk.isError).toBe(false);
      expect(risk.data).toEqual([]);

      const consultant = await connect(f.consultant.token);
      const denied = await call(consultant, 'hours_report', {
        from: '2026-03-01',
        to: '2026-03-31',
      });
      expect(denied.isError).toBe(true);
    });
  });
});
