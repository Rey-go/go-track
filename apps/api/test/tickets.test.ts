import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, type TestUser } from './harness.js';

describe('clientes, proyectos y tickets con SLA', () => {
  const h = new Harness();
  let admin: TestUser;
  let dm: TestUser;
  let otherDm: TestUser;
  let pm: TestUser;
  let consultant: TestUser;
  let outsider: TestUser;
  let customer: TestUser;
  let finance: TestUser;
  let clientId: string;
  let contractId: string;
  let projectId: string;

  beforeAll(async () => {
    await h.start();
    admin = await h.user(['admin'], 'admin');
    dm = await h.user(['delivery_manager'], 'dm');
    otherDm = await h.user(['delivery_manager'], 'dm2');
    pm = await h.user(['project_manager'], 'pm');
    consultant = await h.user(['consultant'], 'consultor');
    outsider = await h.user(['consultant'], 'ajeno');
    customer = await h.user(['client'], 'cliente');
    finance = await h.user(['finance'], 'finanzas');

    // Cliente 24x7 para que el SLA sea predecible en las pruebas.
    const client = await h.request('POST', '/clients', {
      token: admin.token,
      body: {
        code: 'acme',
        name: 'ACME S.A.',
        country: 'cl',
        timezone: 'America/Santiago',
        businessHours: { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' },
      },
    });
    expect(client.status).toBe(201);
    h.expectContract('createClient', client);
    clientId = client.body.id;

    const managers = await h.request('PUT', `/clients/${clientId}/managers`, {
      token: admin.token,
      body: { userIds: [dm.id] },
    });
    expect(managers.status).toBe(200);

    const contract = await h.request('POST', `/clients/${clientId}/contracts`, {
      token: dm.token,
      body: {
        code: 'acme-ams-2027',
        name: 'AMS 2027',
        type: 'ams',
        startDate: '2027-01-01',
        currency: 'USD',
        hourBank: 400,
      },
    });
    expect(contract.status).toBe(201);
    h.expectContract('createContract', contract);
    contractId = contract.body.id;

    const sla = await h.request('PUT', `/contracts/${contractId}/sla-policies`, {
      token: dm.token,
      body: {
        policies: [
          {
            priority: 'P1',
            firstResponseMinutes: 30,
            resolutionMinutes: 240,
            businessHoursOnly: false,
          },
          {
            priority: 'P3',
            firstResponseMinutes: 240,
            resolutionMinutes: 2400,
            businessHoursOnly: false,
          },
        ],
      },
    });
    expect(sla.status).toBe(200);
    h.expectContract('setSlaPolicies', sla);

    const project = await h.request('POST', '/projects', {
      token: dm.token,
      body: { clientId, contractId, code: 'acme-ibp', name: 'IBP ACME', methodology: 'support' },
    });
    expect(project.status).toBe(201);
    h.expectContract('createProject', project);
    projectId = project.body.id;

    const members = await h.request('PUT', `/projects/${projectId}/members`, {
      token: dm.token,
      body: {
        members: [
          { userId: pm.id, role: 'pm' },
          { userId: consultant.id, role: 'consultant', allocationPct: 50 },
          { userId: customer.id, role: 'client' },
        ],
      },
    });
    expect(members.status).toBe(200);
    h.expectContract('setProjectMembers', members);
  });
  afterAll(() => h.stop());

  const newTicket = (token: string, body: Record<string, unknown> = {}) =>
    h.request('POST', '/tickets', {
      token,
      body: {
        projectId,
        type: 'incident',
        priority: 'P3',
        title: 'El forecast no carga',
        description: 'Detalle…',
        ...body,
      },
    });

  describe('clientes y alcance', () => {
    it('cada Delivery Manager ve solo sus clientes', async () => {
      const mine = await h.request('GET', '/clients', { token: dm.token });
      h.expectContract('listClients', mine);
      expect(mine.body.data.map((c: { id: string }) => c.id)).toEqual([clientId]);
      const other = await h.request('GET', '/clients', { token: otherDm.token });
      expect(other.body.data).toEqual([]);
      expect(
        (await h.request('GET', `/clients/${clientId}`, { token: otherDm.token })).status,
      ).toBe(404);
    });

    it('un Delivery Manager no puede crear clientes ni asignar managers', async () => {
      const res = await h.request('POST', '/clients', {
        token: dm.token,
        body: { code: 'otro', name: 'Otro', timezone: 'America/Lima' },
      });
      expect(res.status).toBe(403);
    });

    it('valida la zona horaria y el código único', async () => {
      const tz = await h.request('POST', '/clients', {
        token: admin.token,
        body: { code: 'x1', name: 'X', timezone: 'Marte/Base' },
      });
      expect(tz.status).toBe(400);
      const dup = await h.request('POST', '/clients', {
        token: admin.token,
        body: { code: 'ACME', name: 'Dup', timezone: 'UTC' },
      });
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('client_code_exists');
    });

    it('solo se asignan como managers usuarios con rol Delivery Manager', async () => {
      const res = await h.request('PUT', `/clients/${clientId}/managers`, {
        token: admin.token,
        body: { userIds: [pm.id] },
      });
      expect(res.status).toBe(400);
    });

    it('feriados del cliente', async () => {
      const set = await h.request('PUT', `/clients/${clientId}/holidays`, {
        token: dm.token,
        body: { holidays: [{ date: '2027-01-01', name: 'Año Nuevo' }] },
      });
      expect(set.status).toBe(200);
      h.expectContract('setClientHolidays', set);
      expect(set.body.data).toEqual([{ date: '2027-01-01', name: 'Año Nuevo' }]);
    });

    it('el PM ve el cliente de su proyecto y su SLA, pero no lo edita', async () => {
      expect((await h.request('GET', `/clients/${clientId}`, { token: pm.token })).status).toBe(
        200,
      );
      const sla = await h.request('GET', `/contracts/${contractId}/sla-policies`, {
        token: pm.token,
      });
      expect(sla.status).toBe(200);
      h.expectContract('listSlaPolicies', sla);
      expect(
        (await h.request('PATCH', `/clients/${clientId}`, { token: pm.token, body: { name: 'X' } }))
          .status,
      ).toBe(403);
    });

    it('Finanzas ve el cliente pero no los tickets', async () => {
      expect(
        (await h.request('GET', `/clients/${clientId}`, { token: finance.token })).status,
      ).toBe(200);
      expect((await h.request('GET', '/tickets', { token: finance.token })).status).toBe(403);
    });
  });

  describe('proyectos', () => {
    it('un consultor ve solo sus proyectos', async () => {
      const mine = await h.request('GET', '/projects', { token: consultant.token });
      h.expectContract('listProjects', mine);
      expect(mine.body.data.map((p: { id: string }) => p.id)).toEqual([projectId]);
      expect((await h.request('GET', '/projects', { token: outsider.token })).body.data).toEqual(
        [],
      );
      expect(
        (await h.request('GET', `/projects/${projectId}`, { token: outsider.token })).status,
      ).toBe(404);
    });

    it('el PM actualiza el semáforo; el consultor no puede', async () => {
      const ok = await h.request('PATCH', `/projects/${projectId}`, {
        token: pm.token,
        body: { health: 'yellow', healthNote: 'Riesgo en datos maestros' },
      });
      expect(ok.status).toBe(200);
      h.expectContract('updateProject', ok);
      expect(ok.body.health).toBe('yellow');
      const no = await h.request('PATCH', `/projects/${projectId}`, {
        token: consultant.token,
        body: { health: 'red' },
      });
      expect(no.status).toBe(403);
    });

    it('un usuario del cliente solo puede ser miembro con rol client', async () => {
      const res = await h.request('PUT', `/projects/${projectId}/members`, {
        token: pm.token,
        body: { members: [{ userId: customer.id, role: 'consultant' }] },
      });
      expect(res.status).toBe(400);
    });

    it('el contrato debe pertenecer al cliente', async () => {
      const other = await h.request('POST', '/clients', {
        token: admin.token,
        body: { code: 'beta', name: 'Beta', timezone: 'UTC' },
      });
      const res = await h.request('POST', '/projects', {
        token: admin.token,
        body: { clientId: other.body.id, contractId, code: 'beta-1', name: 'Beta 1' },
      });
      expect(res.status).toBe(400);
    });
  });

  describe('tickets', () => {
    it('el cliente crea un ticket y el SLA arranca según el contrato', async () => {
      const res = await newTicket(customer.token);
      expect(res.status).toBe(201);
      h.expectContract('createTicket', res);
      expect(res.body.code).toMatch(/^GT-\d+$/);
      expect(res.body).toMatchObject({ status: 'new', requesterId: customer.id, assigneeId: null });
      expect(res.body.sla.firstResponse).toMatchObject({
        targetMinutes: 240,
        status: 'running',
        businessHoursOnly: false,
      });
      expect(res.body.sla.resolution.targetMinutes).toBe(2400);

      const dueIn = new Date(res.body.sla.firstResponse.dueAt).getTime() - Date.now();
      expect(dueIn).toBeGreaterThan(239 * 60_000);
      expect(dueIn).toBeLessThanOrEqual(240 * 60_000);

      const events = await h.sql<{ type: string }>(
        `select type from outbox where payload->>'ticketId' = $1`,
        [res.body.id],
      );
      expect(events.map((e) => e.type)).toEqual(['ticket.created']);
    });

    it('un consultor de otro proyecto no ve el ticket (404)', async () => {
      const t = await newTicket(customer.token);
      expect(
        (await h.request('GET', `/tickets/${t.body.id}`, { token: outsider.token })).status,
      ).toBe(404);
      const list = await h.request('GET', '/tickets', { token: outsider.token });
      expect(list.body.data).toEqual([]);
    });

    it('se puede buscar por código', async () => {
      const t = await newTicket(customer.token, { title: 'Buscar por código' });
      const byCode = await h.request('GET', `/tickets/${t.body.code}`, { token: pm.token });
      expect(byCode.status).toBe(200);
      expect(byCode.body.id).toBe(t.body.id);
      const list = await h.request('GET', `/tickets?q=${t.body.code}`, { token: pm.token });
      expect(list.body.data.map((x: { id: string }) => x.id)).toEqual([t.body.id]);
    });

    it('flujo completo: asignar, responder, esperar al cliente, resolver y cerrar', async () => {
      const t = await newTicket(customer.token);
      const id = t.body.id;

      // Solo miembros internos pueden ser responsables.
      const bad = await h.request('POST', `/tickets/${id}/assign`, {
        token: pm.token,
        body: { assigneeId: outsider.id },
      });
      expect(bad.status).toBe(400);
      const assigned = await h.request('POST', `/tickets/${id}/assign`, {
        token: pm.token,
        body: { assigneeId: consultant.id },
      });
      expect(assigned.status).toBe(200);
      h.expectContract('assignTicket', assigned);
      expect(assigned.body).toMatchObject({ status: 'assigned', assigneeId: consultant.id });

      // El consultor no puede asignar.
      const noAssign = await h.request('POST', `/tickets/${id}/assign`, {
        token: consultant.token,
        body: { assigneeId: pm.id },
      });
      expect(noAssign.status).toBe(403);

      // Nota interna: el cliente no la ve.
      const internal = await h.request('POST', `/tickets/${id}/comments`, {
        token: consultant.token,
        body: { body: 'Revisar job de CPI', visibility: 'internal' },
      });
      expect(internal.status).toBe(201);
      h.expectContract('createTicketComment', internal);

      // Respuesta pública: cumple la primera respuesta.
      const reply = await h.request('POST', `/tickets/${id}/comments`, {
        token: consultant.token,
        body: { body: 'Estamos revisando, ¿nos envías el log?' },
      });
      expect(reply.status).toBe(201);
      const afterReply = await h.request('GET', `/tickets/${id}`, { token: consultant.token });
      expect(afterReply.body.firstRespondedAt).not.toBeNull();
      expect(afterReply.body.sla.firstResponse.status).toBe('met');

      const customerView = await h.request('GET', `/tickets/${id}/comments`, {
        token: customer.token,
      });
      h.expectContract('listTicketComments', customerView);
      expect(customerView.body.data.map((c: { visibility: string }) => c.visibility)).toEqual([
        'public',
      ]);
      const teamView = await h.request('GET', `/tickets/${id}/comments`, { token: pm.token });
      expect(teamView.body.data).toHaveLength(2);

      // El cliente no puede escribir notas internas ni mover el ticket a resuelto.
      expect(
        (
          await h.request('POST', `/tickets/${id}/comments`, {
            token: customer.token,
            body: { body: 'x', visibility: 'internal' },
          })
        ).status,
      ).toBe(403);
      const customerResolve = await h.request('POST', `/tickets/${id}/transition`, {
        token: customer.token,
        body: { to: 'resolved' },
      });
      expect(customerResolve.status).toBe(409);
      expect(customerResolve.body.code).toBe('invalid_transition');

      // Esperar al cliente pausa el SLA de resolución.
      const waiting = await h.request('POST', `/tickets/${id}/transition`, {
        token: consultant.token,
        body: { to: 'waiting_customer' },
      });
      expect(waiting.status).toBe(200);
      h.expectContract('transitionTicket', waiting);
      expect(waiting.body.sla.resolution).toMatchObject({ status: 'paused', dueAt: null });

      // La respuesta del cliente lo devuelve a "en progreso" y reanuda el SLA.
      await h.request('POST', `/tickets/${id}/comments`, {
        token: customer.token,
        body: { body: 'Adjunto el log' },
      });
      const resumed = await h.request('GET', `/tickets/${id}`, { token: consultant.token });
      expect(resumed.body.status).toBe('in_progress');
      expect(resumed.body.sla.resolution.status).toBe('running');

      // Resolver cumple el SLA de resolución; el cliente acepta cerrando.
      const resolved = await h.request('POST', `/tickets/${id}/transition`, {
        token: consultant.token,
        body: { to: 'resolved', comment: 'Se corrigió el mapeo del extractor' },
      });
      expect(resolved.body).toMatchObject({ status: 'resolved' });
      expect(resolved.body.sla.resolution.status).toBe('met');
      expect(resolved.body.resolvedAt).not.toBeNull();

      const closed = await h.request('POST', `/tickets/${id}/transition`, {
        token: customer.token,
        body: { to: 'closed' },
      });
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('closed');

      // Cerrado no admite comentarios hasta reabrirse.
      expect(
        (
          await h.request('POST', `/tickets/${id}/comments`, {
            token: customer.token,
            body: { body: 'hola' },
          })
        ).status,
      ).toBe(409);
      const reopened = await h.request('POST', `/tickets/${id}/transition`, {
        token: customer.token,
        body: { to: 'in_progress' },
      });
      expect(reopened.body).toMatchObject({
        status: 'in_progress',
        resolvedAt: null,
        closedAt: null,
      });
      expect(reopened.body.sla.resolution.status).toBe('running');

      // Historial: el equipo lo ve, el cliente no.
      const history = await h.request('GET', `/tickets/${id}/history`, { token: pm.token });
      expect(history.status).toBe(200);
      h.expectContract('getTicketHistory', history);
      expect(history.body.data.map((e: { action: string }) => e.action)).toContain(
        'ticket.reopened',
      );
      expect(
        (await h.request('GET', `/tickets/${id}/history`, { token: customer.token })).status,
      ).toBe(403);

      const events = await h.sql<{ type: string }>(
        `select type from outbox where payload->>'ticketId' = $1 order by id`,
        [id],
      );
      expect(events.map((e) => e.type)).toEqual([
        'ticket.created',
        'ticket.assigned',
        'ticket.commented',
        'ticket.commented',
        'ticket.status_changed',
        'ticket.commented',
        'ticket.status_changed',
        'ticket.status_changed',
        'ticket.status_changed',
      ]);
    });

    it('cambiar la prioridad exige tickets:assign y recalcula el SLA', async () => {
      const t = await newTicket(customer.token);
      const read = await h.request('GET', `/tickets/${t.body.id}`, { token: pm.token });
      const denied = await h.request('PATCH', `/tickets/${t.body.id}`, {
        token: consultant.token,
        body: { priority: 'P1' },
      });
      expect(denied.status).toBe(403);
      const res = await h.request('PATCH', `/tickets/${t.body.id}`, {
        token: pm.token,
        body: { priority: 'P1' },
        headers: { 'if-match': read.headers.etag as string },
      });
      expect(res.status).toBe(200);
      h.expectContract('updateTicket', res);
      expect(res.body.sla.firstResponse.targetMinutes).toBe(30);
      expect(res.body.sla.resolution.targetMinutes).toBe(240);
      const dueIn = new Date(res.body.sla.firstResponse.dueAt).getTime() - Date.now();
      expect(dueIn).toBeLessThanOrEqual(30 * 60_000);

      // Un cliente externo no edita tickets.
      expect(
        (
          await h.request('PATCH', `/tickets/${t.body.id}`, {
            token: customer.token,
            body: { title: 'Otro título' },
          })
        ).status,
      ).toBe(403);
    });

    it('sin política para la prioridad, el ticket no tiene SLA', async () => {
      const t = await newTicket(customer.token, { priority: 'P4' });
      expect(t.body.sla).toEqual({ firstResponse: null, resolution: null });
    });

    it('filtros: mis tickets, varios estados y en riesgo', async () => {
      const t = await newTicket(pm.token, { title: 'Para filtro' });
      await h.request('POST', `/tickets/${t.body.id}/assign`, {
        token: pm.token,
        body: { assigneeId: consultant.id },
      });

      const mine = await h.request('GET', '/tickets?assigneeId=me&status=assigned,in_progress', {
        token: consultant.token,
      });
      expect(mine.status).toBe(200);
      h.expectContract('listTickets', mine);
      expect(mine.body.data.map((x: { id: string }) => x.id)).toContain(t.body.id);
      expect(
        mine.body.data.every((x: { status: string }) =>
          ['assigned', 'in_progress'].includes(x.status),
        ),
      ).toBe(true);

      // Fuerza un vencimiento pasado para comprobar el filtro de riesgo.
      await h.sql(
        `update sla_clocks set due_at = now() - interval '1 minute' where ticket_id = $1 and metric = 'resolution'`,
        [t.body.id],
      );
      const risk = await h.request('GET', '/tickets?slaAtRisk=true', { token: pm.token });
      expect(risk.body.data.map((x: { id: string }) => x.id)).toContain(t.body.id);

      const bad = await h.request('GET', '/tickets?status=abierto', { token: pm.token });
      expect(bad.status).toBe(400);
    });

    it('con Idempotency-Key un reintento no duplica el ticket', async () => {
      const headers = { 'idempotency-key': 'ticket-retry-0001' };
      const body = {
        projectId,
        type: 'request',
        priority: 'P3',
        title: 'Nuevo usuario',
        description: 'Alta de usuario',
      };
      const first = await h.request('POST', '/tickets', { token: customer.token, body, headers });
      const retry = await h.request('POST', '/tickets', { token: customer.token, body, headers });
      expect(retry.body.id).toBe(first.body.id);
    });

    it('no se crean tickets en proyectos ajenos ni cerrados', async () => {
      expect((await newTicket(outsider.token)).status).toBe(404);
      const closedProject = await h.request('POST', '/projects', {
        token: dm.token,
        body: { clientId, code: 'acme-old', name: 'Antiguo' },
      });
      await h.request('PATCH', `/projects/${closedProject.body.id}`, {
        token: dm.token,
        body: { status: 'closed' },
      });
      const res = await h.request('POST', '/tickets', {
        token: dm.token,
        body: {
          projectId: closedProject.body.id,
          type: 'incident',
          priority: 'P3',
          title: 'Algo',
          description: 'x',
        },
      });
      expect(res.status).toBe(409);
    });
  });
});
