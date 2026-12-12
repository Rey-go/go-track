import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ProjectFixture, projectFixture } from './fixtures.js';
import { Harness } from './harness.js';

describe('tarifas, hitos, facturas, pagos e informes', () => {
  const h = new Harness();
  let f: ProjectFixture;
  let kickoffId: string;
  let goLiveId: string;
  let invoiceId: string;

  beforeAll(async () => {
    await h.start();
    f = await projectFixture(h, 'fin');
  });
  afterAll(() => h.stop());

  describe('tarifas y costos', () => {
    it('Finanzas define tarifas: general y por persona', async () => {
      const res = await h.request('PUT', `/projects/${f.projectId}/rates`, {
        token: f.finance.token,
        body: {
          rates: [
            { hourlyRate: '100', validFrom: '2026-01-01' },
            { userId: f.consultant.id, hourlyRate: '150.00', validFrom: '2026-01-01' },
          ],
        },
      });
      expect(res.status).toBe(200);
      h.expectContract('setProjectRates', res);
      expect(res.body).toEqual({
        currency: 'USD',
        data: [
          { userId: null, hourlyRate: '100.00', validFrom: '2026-01-01' },
          { userId: f.consultant.id, hourlyRate: '150.00', validFrom: '2026-01-01' },
        ],
      });
    });

    it('solo miembros del proyecto tienen tarifa propia y sin repetir', async () => {
      const outsider = await h.request('PUT', `/projects/${f.projectId}/rates`, {
        token: f.finance.token,
        body: { rates: [{ userId: f.outsider.id, hourlyRate: '90', validFrom: '2026-01-01' }] },
      });
      expect(outsider.status).toBe(400);
      h.expectContract('setProjectRates', outsider);
      const dup = await h.request('PUT', `/projects/${f.projectId}/rates`, {
        token: f.finance.token,
        body: {
          rates: [
            { hourlyRate: '90', validFrom: '2026-01-01' },
            { hourlyRate: '95', validFrom: '2026-01-01' },
          ],
        },
      });
      expect(dup.status).toBe(400);
    });

    it('el DM ve las tarifas de su cliente; PM y consultor no', async () => {
      const dm = await h.request('GET', `/projects/${f.projectId}/rates`, { token: f.dm.token });
      expect(dm.status).toBe(200);
      h.expectContract('listProjectRates', dm);
      for (const token of [f.pm.token, f.consultant.token, f.customer.token]) {
        const res = await h.request('GET', `/projects/${f.projectId}/rates`, { token });
        expect(res.status).toBe(403);
      }
      // El DM ve tarifas, pero no las cambia.
      const put = await h.request('PUT', `/projects/${f.projectId}/rates`, {
        token: f.dm.token,
        body: { rates: [] },
      });
      expect(put.status).toBe(403);
    });

    it('el costo por persona solo lo ven Finanzas y Dirección', async () => {
      for (const [user, cost] of [
        [f.consultant, '60'],
        [f.consultant2, '50'],
      ] as const) {
        const res = await h.request('PUT', `/users/${user.id}/costs`, {
          token: f.finance.token,
          body: { costs: [{ hourlyCost: cost, currency: 'USD', validFrom: '2026-01-01' }] },
        });
        expect(res.status).toBe(200);
        h.expectContract('setUserCosts', res);
      }
      const director = await h.request('GET', `/users/${f.consultant.id}/costs`, {
        token: f.director.token,
      });
      expect(director.status).toBe(200);
      h.expectContract('listUserCosts', director);
      expect(director.body.data).toEqual([
        { hourlyCost: '60.00', currency: 'USD', validFrom: '2026-01-01' },
      ]);
      // El DM tiene rates:read solo en sus clientes: no ve costos de personas.
      const dm = await h.request('GET', `/users/${f.consultant.id}/costs`, { token: f.dm.token });
      expect(dm.status).toBe(403);
      h.expectContract('listUserCosts', dm);
      expect(
        (await h.request('GET', `/users/${f.consultant.id}/costs`, { token: f.pm.token })).status,
      ).toBe(403);
    });
  });

  describe('hitos y facturas', () => {
    it('Finanzas crea hitos; el PM ve el estado sin montos', async () => {
      const kickoff = await h.request('POST', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
        body: { name: 'Kickoff', amount: '1000', dueDate: '2026-02-01' },
      });
      expect(kickoff.status).toBe(201);
      h.expectContract('createBillingMilestone', kickoff);
      expect(kickoff.body).toMatchObject({ amount: '1000.00', currency: 'USD', status: 'planned' });
      kickoffId = kickoff.body.id;

      const goLive = await h.request('POST', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
        body: { name: 'Go-live', amount: '2500.5', dueDate: '2099-01-01' },
      });
      goLiveId = goLive.body.id;

      const pm = await h.request('GET', `/projects/${f.projectId}/billing-milestones`, {
        token: f.pm.token,
      });
      expect(pm.status).toBe(200);
      h.expectContract('listBillingMilestones', pm);
      expect(pm.body.data.map((m: { name: string; amount: null }) => [m.name, m.amount])).toEqual([
        ['Kickoff', null],
        ['Go-live', null],
      ]);
      expect(pm.body.data[0].overdue).toBe(true);

      const dm = await h.request('GET', `/projects/${f.projectId}/billing-milestones`, {
        token: f.dm.token,
      });
      expect(dm.body.data[1].amount).toBe('2500.50');

      for (const token of [f.consultant.token, f.customer.token, f.outsider.token]) {
        expect(
          (await h.request('GET', `/projects/${f.projectId}/billing-milestones`, { token })).status,
        ).toBe(403);
      }
      // El PM no crea hitos.
      expect(
        (
          await h.request('POST', `/projects/${f.projectId}/billing-milestones`, {
            token: f.pm.token,
            body: { name: 'X', amount: '1', dueDate: '2026-02-01' },
          })
        ).status,
      ).toBe(403);
    });

    it('solo se factura un hito listo', async () => {
      const notReady = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: {
          projectId: f.projectId,
          number: 'F-001',
          issueDate: '2026-02-01',
          dueDate: '2026-03-01',
          milestoneIds: [kickoffId],
        },
      });
      expect(notReady.status).toBe(409);
      h.expectContract('createInvoice', notReady);
      expect(notReady.body.code).toBe('milestone_not_ready');

      const ready = await h.request('PATCH', `/billing-milestones/${kickoffId}`, {
        token: f.finance.token,
        body: { status: 'ready' },
        headers: { 'if-match': '"1"' },
      });
      expect(ready.status).toBe(200);
      h.expectContract('updateBillingMilestone', ready);
      expect(ready.headers.etag).toBe('"2"');

      const [event] = await h.sql<{ type: string }>(
        `select type from outbox where type = 'billing_milestone.ready' and payload->>'milestoneId' = $1`,
        [kickoffId],
      );
      expect(event?.type).toBe('billing_milestone.ready');
    });

    it('factura por hitos: suma los montos y es idempotente', async () => {
      const body = {
        projectId: f.projectId,
        number: 'F-001',
        issueDate: '2026-02-01',
        dueDate: '2026-03-01',
        milestoneIds: [kickoffId],
      };
      const res = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body,
        headers: { 'idempotency-key': 'factura-f001' },
      });
      expect(res.status).toBe(201);
      h.expectContract('createInvoice', res);
      expect(res.headers.location).toBe(`/api/v1/invoices/${res.body.id}`);
      expect(res.body).toMatchObject({
        amount: '1000.00',
        paidAmount: '0.00',
        balance: '1000.00',
        status: 'issued',
        milestoneIds: [kickoffId],
        payments: [],
      });
      invoiceId = res.body.id;

      const replay = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body,
        headers: { 'idempotency-key': 'factura-f001' },
      });
      expect(replay.status).toBe(201);
      expect(replay.body.id).toBe(invoiceId);

      const milestones = await h.request('GET', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
      });
      expect(milestones.body.data[0]).toMatchObject({ status: 'invoiced', invoiceId });

      // Un hito facturado no se edita.
      const edit = await h.request('PATCH', `/billing-milestones/${kickoffId}`, {
        token: f.finance.token,
        body: { amount: '1' },
      });
      expect(edit.status).toBe(409);
    });

    it('rechaza número repetido, hitos y monto a la vez, y fechas invertidas', async () => {
      const base = { projectId: f.projectId, issueDate: '2026-02-01', dueDate: '2026-03-01' };
      const dup = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: { ...base, number: 'f-001', amount: '10' },
      });
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('invoice_number_taken');
      const both = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: { ...base, number: 'F-009', amount: '10', milestoneIds: [goLiveId] },
      });
      expect(both.status).toBe(400);
      const dates = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: { ...base, number: 'F-009', amount: '10', dueDate: '2026-01-01' },
      });
      expect(dates.status).toBe(400);
      // El DM ve facturas pero no las emite.
      const dm = await h.request('POST', '/invoices', {
        token: f.dm.token,
        body: { ...base, number: 'F-009', amount: '10' },
      });
      expect(dm.status).toBe(403);
    });

    it('el PM ve la factura sin montos; el consultor no la ve', async () => {
      const pm = await h.request('GET', `/invoices/${invoiceId}`, { token: f.pm.token });
      expect(pm.status).toBe(200);
      h.expectContract('getInvoice', pm);
      expect(pm.body).toMatchObject({ amount: null, paidAmount: null, balance: null });
      expect(
        (await h.request('GET', `/invoices/${invoiceId}`, { token: f.consultant.token })).status,
      ).toBe(403);
      const other = await h.user(['project_manager'], 'fin-otro-pm');
      expect(
        (await h.request('GET', `/invoices/${invoiceId}`, { token: other.token })).status,
      ).toBe(404);
    });
  });

  describe('pagos', () => {
    it('pagos parciales hasta completar; no se excede el saldo', async () => {
      expect(
        (
          await h.request('POST', `/invoices/${invoiceId}/payments`, {
            token: f.dm.token,
            body: { amount: '100', paidOn: '2026-02-15', method: 'transfer' },
          })
        ).status,
      ).toBe(403);

      const first = await h.request('POST', `/invoices/${invoiceId}/payments`, {
        token: f.finance.token,
        body: { amount: '400', paidOn: '2026-02-15', method: 'transfer', reference: 'TRX-1' },
        headers: { 'idempotency-key': 'pago-f001-1' },
      });
      expect(first.status).toBe(201);
      h.expectContract('recordPayment', first);
      expect(first.body).toMatchObject({
        status: 'partially_paid',
        paidAmount: '400.00',
        balance: '600.00',
      });
      expect(first.body.payments).toHaveLength(1);

      const replay = await h.request('POST', `/invoices/${invoiceId}/payments`, {
        token: f.finance.token,
        body: { amount: '400', paidOn: '2026-02-15', method: 'transfer', reference: 'TRX-1' },
        headers: { 'idempotency-key': 'pago-f001-1' },
      });
      expect(replay.body.payments).toHaveLength(1);

      const over = await h.request('POST', `/invoices/${invoiceId}/payments`, {
        token: f.finance.token,
        body: { amount: '700', paidOn: '2026-02-20', method: 'transfer' },
      });
      expect(over.status).toBe(409);
      h.expectContract('recordPayment', over);
      expect(over.body.code).toBe('payment_exceeds_balance');

      const rest = await h.request('POST', `/invoices/${invoiceId}/payments`, {
        token: f.finance.token,
        body: { amount: '600.00', paidOn: '2026-02-20', method: 'check' },
      });
      expect(rest.body).toMatchObject({ status: 'paid', balance: '0.00' });

      const milestones = await h.request('GET', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
      });
      expect(milestones.body.data[0]).toMatchObject({ status: 'paid', overdue: false });

      const paidAgain = await h.request('POST', `/invoices/${invoiceId}/payments`, {
        token: f.finance.token,
        body: { amount: '1', paidOn: '2026-02-21', method: 'cash' },
      });
      expect(paidAgain.body.code).toBe('invoice_paid');
    });

    it('una factura con pagos no se anula; una sin pagos sí y libera sus hitos', async () => {
      const blocked = await h.request('POST', `/invoices/${invoiceId}/void`, {
        token: f.finance.token,
        body: { reason: 'Error' },
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('invoice_has_payments');

      await h.request('PATCH', `/billing-milestones/${goLiveId}`, {
        token: f.finance.token,
        body: { status: 'ready' },
      });
      const invoice = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: {
          projectId: f.projectId,
          number: 'F-002',
          issueDate: '2026-03-01',
          dueDate: '2026-04-01',
          milestoneIds: [goLiveId],
        },
      });
      expect(invoice.body.amount).toBe('2500.50');
      const voided = await h.request('POST', `/invoices/${invoice.body.id}/void`, {
        token: f.finance.token,
        body: { reason: 'Se reemplaza por otra' },
      });
      expect(voided.status).toBe(200);
      h.expectContract('voidInvoice', voided);
      expect(voided.body).toMatchObject({
        status: 'void',
        balance: '0.00',
        voidReason: 'Se reemplaza por otra',
        milestoneIds: [],
      });
      const milestones = await h.request('GET', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
      });
      expect(milestones.body.data[1]).toMatchObject({ status: 'ready', invoiceId: null });
    });

    it('factura por monto libre vencida aparece en el filtro de vencidas', async () => {
      const res = await h.request('POST', '/invoices', {
        token: f.finance.token,
        body: {
          projectId: f.projectId,
          number: 'F-003',
          issueDate: '2026-01-01',
          dueDate: '2026-01-31',
          amount: '50',
          notes: 'Horas de enero',
        },
      });
      expect(res.status).toBe(201);
      expect(res.body.overdue).toBe(true);

      const overdue = await h.request('GET', '/invoices?overdue=true', { token: f.finance.token });
      expect(overdue.status).toBe(200);
      h.expectContract('listInvoices', overdue);
      expect(overdue.body.data.map((i: { number: string }) => i.number)).toEqual(['F-003']);

      const all = await h.request('GET', `/invoices?projectId=${f.projectId}&limit=2`, {
        token: f.pm.token,
      });
      h.expectContract('listInvoices', all);
      expect(all.body.data).toHaveLength(2);
      expect(all.body.nextCursor).not.toBeNull();
      expect(all.body.data[0].amount).toBeNull();

      const outsider = await h.request('GET', '/invoices', { token: f.director.token });
      expect(outsider.body.data.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('rentabilidad e informes', () => {
    beforeAll(async () => {
      const log = async (token: string, minutes: number, billable = true) => {
        const res = await h.request('POST', '/time-entries', {
          token,
          body: {
            projectId: f.projectId,
            date: '2026-03-02',
            minutes,
            description: 'Configuración',
            billable,
          },
        });
        expect(res.status).toBe(201);
        return res.body.id as string;
      };
      const mine = [await log(f.consultant.token, 120)];
      const theirs = [
        await log(f.consultant2.token, 60),
        await log(f.consultant2.token, 30, false),
      ];
      for (const [token, ids] of [
        [f.consultant.token, mine],
        [f.consultant2.token, theirs],
      ] as const) {
        const res = await h.request('POST', '/time-entries/submit', { token, body: { ids } });
        expect(res.status).toBe(200);
      }
      const decided = await h.request('POST', '/time-entries/decide', {
        token: f.pm.token,
        body: { ids: [...mine, ...theirs], decision: 'approve' },
      });
      expect(decided.status).toBe(200);
    });

    it('valoriza las horas con la tarifa y el costo vigentes', async () => {
      const res = await h.request('GET', `/projects/${f.projectId}/financials`, {
        token: f.finance.token,
      });
      expect(res.status).toBe(200);
      h.expectContract('getProjectFinancials', res);
      // Ingreso: 2 h × 150 + 1 h × 100 = 400. Costo: 2 h × 60 + 1,5 h × 50 = 195.
      expect(res.body).toEqual({
        projectId: f.projectId,
        currency: 'USD',
        contractType: 'hour_bank',
        revenueBasis: 'hours',
        revenue: '400.00',
        cost: '195.00',
        margin: '205.00',
        marginPct: 51.3,
        milestonesTotal: '3500.50',
        invoiced: '1050.00',
        collected: '1000.00',
        outstanding: '50.00',
        overdue: '50.00',
        hours: {
          approvedMinutes: 210,
          billableMinutes: 180,
          unratedMinutes: 0,
          uncostedMinutes: 0,
        },
      });
    });

    it('la rentabilidad la ven Finanzas, Dirección y el DM; no el PM', async () => {
      for (const token of [f.director.token, f.dm.token]) {
        expect(
          (await h.request('GET', `/projects/${f.projectId}/financials`, { token })).status,
        ).toBe(200);
      }
      for (const token of [f.pm.token, f.consultant.token, f.admin.token]) {
        expect(
          (await h.request('GET', `/projects/${f.projectId}/financials`, { token })).status,
        ).toBe(403);
      }
    });

    it('informe de horas por persona dentro del alcance', async () => {
      const res = await h.request(
        'GET',
        '/reports/hours?from=2026-03-01&to=2026-03-31&groupBy=user',
        { token: f.pm.token },
      );
      expect(res.status).toBe(200);
      h.expectContract('getHoursReport', res);
      expect(
        res.body.rows.map((r: { key: string; totalMinutes: number; billableMinutes: number }) => [
          r.key,
          r.totalMinutes,
          r.billableMinutes,
        ]),
      ).toEqual([
        [f.consultant.id, 120, 120],
        [f.consultant2.id, 90, 60],
      ]);
      expect(res.body.totals).toMatchObject({ totalMinutes: 210, approvedMinutes: 210 });

      const project = await h.request(
        'GET',
        `/reports/hours?from=2026-03-01&to=2026-03-31&projectId=${f.projectId}`,
        { token: f.finance.token },
      );
      expect(project.body.rows[0].label).toBe('FIN-P1 · Implementación IBP');

      const other = await h.user(['project_manager'], 'fin-pm-ajeno');
      const empty = await h.request('GET', '/reports/hours?from=2026-03-01&to=2026-03-31', {
        token: other.token,
      });
      expect(empty.body.rows).toEqual([]);

      expect(
        (
          await h.request('GET', '/reports/hours?from=2026-03-31&to=2026-03-01', {
            token: f.pm.token,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.request('GET', '/reports/hours?from=2026-03-01&to=2026-03-31', {
            token: f.consultant.token,
          })
        ).status,
      ).toBe(403);
    });

    it('cartera por cliente con antigüedad', async () => {
      const res = await h.request('GET', '/reports/receivables', { token: f.finance.token });
      expect(res.status).toBe(200);
      h.expectContract('getReceivablesReport', res);
      const row = res.body.rows.find((r: { clientId: string }) => r.clientId === f.clientId);
      expect(row).toEqual({
        clientId: f.clientId,
        clientName: 'FIN S.A.',
        currency: 'USD',
        invoiced: '1050.00',
        collected: '1000.00',
        outstanding: '50.00',
        aging: {
          current: '0.00',
          days1to30: '0.00',
          days31to60: '0.00',
          days61to90: '0.00',
          over90: '50.00',
        },
      });
      const dm = await h.request('GET', '/reports/receivables', { token: f.dm.token });
      expect(dm.body.rows).toHaveLength(1);
      expect((await h.request('GET', '/reports/receivables', { token: f.pm.token })).status).toBe(
        403,
      );
    });
  });
});
