import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ProjectFixture, projectFixture } from './fixtures.js';
import { Harness } from './harness.js';

const today = () => new Date().toISOString().slice(0, 10);

describe('fases, tareas, entregables y horas', () => {
  const h = new Harness();
  let f: ProjectFixture;

  beforeAll(async () => {
    await h.start();
    f = await projectFixture(h);
  });
  afterAll(() => h.stop());

  describe('fases y tareas', () => {
    let phaseId: string;
    let taskId: string;

    it('el PM crea fases SAP Activate en orden', async () => {
      for (const name of ['Prepare', 'Explore', 'Realize']) {
        const res = await h.request('POST', `/projects/${f.projectId}/phases`, {
          token: f.pm.token,
          body: { name },
        });
        expect(res.status).toBe(201);
        h.expectContract('createPhase', res);
      }
      const list = await h.request('GET', `/projects/${f.projectId}/phases`, {
        token: f.consultant.token,
      });
      h.expectContract('listPhases', list);
      expect(list.body.data.map((p: { name: string }) => p.name)).toEqual([
        'Prepare',
        'Explore',
        'Realize',
      ]);
      phaseId = list.body.data[1].id;
    });

    it('un consultor no crea fases ni tareas', async () => {
      expect(
        (
          await h.request('POST', `/projects/${f.projectId}/phases`, {
            token: f.consultant.token,
            body: { name: 'X' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await h.request('POST', `/projects/${f.projectId}/tasks`, {
            token: f.consultant.token,
            body: { title: 'X' },
          })
        ).status,
      ).toBe(403);
    });

    it('el PM crea tareas y entregables asignados a miembros', async () => {
      const task = await h.request('POST', `/projects/${f.projectId}/tasks`, {
        token: f.pm.token,
        body: {
          phaseId,
          title: 'Taller de diseño Demand',
          assigneeId: f.consultant.id,
          dueDate: '2026-01-15',
          estimateMinutes: 480,
        },
      });
      expect(task.status).toBe(201);
      h.expectContract('createTask', task);
      taskId = task.body.id;

      const deliverable = await h.request('POST', `/projects/${f.projectId}/tasks`, {
        token: f.pm.token,
        body: {
          phaseId,
          title: 'BBP Demand Planning',
          assigneeId: f.consultant.id,
          deliverable: true,
        },
      });
      expect(deliverable.body).toMatchObject({ deliverable: true, deliverableStatus: 'pending' });

      const bad = await h.request('POST', `/projects/${f.projectId}/tasks`, {
        token: f.pm.token,
        body: { title: 'Asignada a alguien ajeno', assigneeId: f.outsider.id },
      });
      expect(bad.status).toBe(400);
    });

    it('el responsable cambia el estado de su tarea, pero nada más', async () => {
      const ok = await h.request('PATCH', `/tasks/${taskId}`, {
        token: f.consultant.token,
        body: { status: 'done' },
      });
      expect(ok.status).toBe(200);
      h.expectContract('updateTask', ok);
      expect(ok.body.status).toBe('done');
      expect(
        (
          await h.request('PATCH', `/tasks/${taskId}`, {
            token: f.consultant.token,
            body: { title: 'Otro' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await h.request('PATCH', `/tasks/${taskId}`, {
            token: f.consultant2.token,
            body: { status: 'todo' },
          })
        ).status,
      ).toBe(403);
    });

    it('filtra mis tareas y entregables', async () => {
      const mine = await h.request('GET', `/projects/${f.projectId}/tasks?assigneeId=me`, {
        token: f.consultant.token,
      });
      h.expectContract('listTasks', mine);
      expect(mine.body.data).toHaveLength(2);
      const deliverables = await h.request(
        'GET',
        `/projects/${f.projectId}/tasks?deliverable=true`,
        { token: f.pm.token },
      );
      expect(deliverables.body.data).toHaveLength(1);
    });

    it('el PM aprueba el entregable', async () => {
      const list = await h.request('GET', `/projects/${f.projectId}/tasks?deliverable=true`, {
        token: f.pm.token,
      });
      const res = await h.request('PATCH', `/tasks/${list.body.data[0].id}`, {
        token: f.pm.token,
        body: { deliverableStatus: 'approved' },
      });
      expect(res.body.deliverableStatus).toBe('approved');
    });

    it('eliminar una fase deja sus tareas sin fase', async () => {
      expect((await h.request('DELETE', `/phases/${phaseId}`, { token: f.pm.token })).status).toBe(
        204,
      );
      const task = await h.request('GET', `/tasks/${taskId}`, { token: f.pm.token });
      expect(task.body.phaseId).toBeNull();
    });

    it('un ajeno no ve las tareas', async () => {
      expect((await h.request('GET', `/tasks/${taskId}`, { token: f.outsider.token })).status).toBe(
        404,
      );
    });
  });

  describe('horas', () => {
    let ticketCode: string;

    beforeAll(async () => {
      const ticket = await h.request('POST', '/tickets', {
        token: f.customer.token,
        body: {
          projectId: f.projectId,
          type: 'incident',
          priority: 'P3',
          title: 'Error en job',
          description: 'x',
        },
      });
      ticketCode = ticket.body.code;
    });

    const log = (token: string, body: Record<string, unknown>) =>
      h.request('POST', '/time-entries', {
        token,
        body: {
          projectId: f.projectId,
          date: today(),
          minutes: 120,
          description: 'Análisis',
          ...body,
        },
      });

    it('un miembro registra horas contra un ticket (por código)', async () => {
      const res = await log(f.consultant.token, { ticketId: ticketCode });
      expect(res.status).toBe(201);
      h.expectContract('createTimeEntry', res);
      expect(res.body).toMatchObject({ status: 'draft', minutes: 120, billable: true });
    });

    it('nadie registra horas en proyectos donde no es miembro', async () => {
      expect((await log(f.outsider.token, {})).status).toBe(404);
      const director = await log(f.director.token, {});
      expect(director.status).toBe(403);
      expect(director.body.code).toBe('not_project_member');
    });

    it('no permite más de 24 h por día ni fechas futuras', async () => {
      const over = await log(f.consultant2.token, { minutes: 1440 });
      expect(over.status).toBe(201);
      const extra = await log(f.consultant2.token, { minutes: 1 });
      expect(extra.status).toBe(409);
      expect(extra.body.code).toBe('daily_limit_exceeded');
      expect((await log(f.consultant.token, { date: '2099-01-01' })).status).toBe(400);
      // Limpia para las pruebas siguientes.
      await h.request('DELETE', `/time-entries/${over.body.id}`, { token: f.consultant2.token });
    });

    it('flujo: enviar, rechazar con motivo, corregir, reenviar y aprobar', async () => {
      const entry = await log(f.consultant.token, { minutes: 60, description: 'Reunión' });

      const submitted = await h.request('POST', '/time-entries/submit', {
        token: f.consultant.token,
        body: { ids: [entry.body.id] },
      });
      expect(submitted.status).toBe(200);
      h.expectContract('submitTimeEntries', submitted);
      expect(submitted.body.data[0].status).toBe('submitted');

      // Enviada ya no se puede corregir.
      expect(
        (
          await h.request('PATCH', `/time-entries/${entry.body.id}`, {
            token: f.consultant.token,
            body: { minutes: 30 },
          })
        ).status,
      ).toBe(409);

      // El consultor no aprueba; el PM sí, pero rechazar exige motivo.
      expect(
        (
          await h.request('POST', '/time-entries/decide', {
            token: f.consultant2.token,
            body: { ids: [entry.body.id], decision: 'approve' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await h.request('POST', '/time-entries/decide', {
            token: f.pm.token,
            body: { ids: [entry.body.id], decision: 'reject' },
          })
        ).status,
      ).toBe(400);
      const rejected = await h.request('POST', '/time-entries/decide', {
        token: f.pm.token,
        body: { ids: [entry.body.id], decision: 'reject', reason: 'Indica el ticket' },
      });
      expect(rejected.status).toBe(200);
      h.expectContract('decideTimeEntries', rejected);
      expect(rejected.body.data[0]).toMatchObject({
        status: 'rejected',
        rejectionReason: 'Indica el ticket',
      });

      const fixed = await h.request('PATCH', `/time-entries/${entry.body.id}`, {
        token: f.consultant.token,
        body: { description: 'Reunión GT ticket' },
      });
      expect(fixed.body).toMatchObject({ status: 'draft', rejectionReason: null });
      h.expectContract('updateTimeEntry', fixed);

      await h.request('POST', '/time-entries/submit', {
        token: f.consultant.token,
        body: { from: today(), to: today() },
      });
      const approved = await h.request('POST', '/time-entries/decide', {
        token: f.pm.token,
        body: { ids: [entry.body.id], decision: 'approve' },
      });
      expect(approved.body.data[0]).toMatchObject({ status: 'approved', approverId: f.pm.id });

      // Aprobada queda bloqueada.
      expect(
        (await h.request('DELETE', `/time-entries/${entry.body.id}`, { token: f.consultant.token }))
          .status,
      ).toBe(409);

      const events = await h.sql<{ type: string }>(
        `select type from outbox where type like 'time.%' order by id`,
      );
      expect(events.map((e) => e.type)).toEqual([
        'time.submitted',
        'time.rejected',
        'time.submitted',
        'time.approved',
      ]);
    });

    it('nadie aprueba sus propias horas', async () => {
      const pmEntry = await log(f.pm.token, { minutes: 30 });
      await h.request('POST', '/time-entries/submit', {
        token: f.pm.token,
        body: { ids: [pmEntry.body.id] },
      });
      const res = await h.request('POST', '/time-entries/decide', {
        token: f.pm.token,
        body: { ids: [pmEntry.body.id], decision: 'approve' },
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('cannot_approve_own_time');
    });

    it('cada uno ve sus horas; el PM ve las del equipo; el consultor no', async () => {
      const mine = await h.request('GET', '/time-entries', { token: f.consultant.token });
      h.expectContract('listTimeEntries', mine);
      expect(mine.body.data.every((e: { userId: string }) => e.userId === f.consultant.id)).toBe(
        true,
      );
      expect(mine.body.totalMinutes).toBe(180);

      const team = await h.request('GET', `/time-entries?userId=all&projectId=${f.projectId}`, {
        token: f.pm.token,
      });
      expect(new Set(team.body.data.map((e: { userId: string }) => e.userId)).size).toBeGreaterThan(
        1,
      );

      expect(
        (await h.request('GET', `/time-entries?userId=${f.pm.id}`, { token: f.consultant.token }))
          .status,
      ).toBe(403);

      // Un PM de otro proyecto no ve estas horas.
      const otherPm = await h.user(['project_manager'], 'pm-otro');
      const other = await h.request('GET', '/time-entries?userId=all', { token: otherPm.token });
      expect(other.body.data).toEqual([]);
    });

    it('resumen del proyecto: avance, tickets y bolsa de horas', async () => {
      const res = await h.request('GET', `/projects/${f.projectId}/summary`, { token: f.pm.token });
      expect(res.status).toBe(200);
      h.expectContract('getProjectSummary', res);
      expect(res.body.tasks).toMatchObject({ total: 1, done: 1, progress: 100 });
      expect(res.body.deliverables).toMatchObject({ total: 1, approved: 1 });
      expect(res.body.tickets.open).toBe(1);
      expect(res.body.hours).toMatchObject({
        approvedMinutes: 60,
        pendingMinutes: 150,
        bankMinutes: 6000,
        bankUsedPct: 1,
      });

      // El cliente ve el consumo de su bolsa; un consultor no ve horas.
      const customer = await h.request('GET', `/projects/${f.projectId}/summary`, {
        token: f.customer.token,
      });
      expect(customer.body.hours.bankMinutes).toBe(6000);
      const consultant = await h.request('GET', `/projects/${f.projectId}/summary`, {
        token: f.consultant.token,
      });
      expect(consultant.body.hours).toBeNull();
    });
  });
});
