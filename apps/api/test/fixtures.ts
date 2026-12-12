import { expect } from 'vitest';
import type { Harness, TestUser } from './harness.js';

export interface ProjectFixture {
  admin: TestUser;
  dm: TestUser;
  pm: TestUser;
  consultant: TestUser;
  consultant2: TestUser;
  outsider: TestUser;
  customer: TestUser;
  finance: TestUser;
  director: TestUser;
  clientId: string;
  contractId: string;
  projectId: string;
}

/** Cliente 24x7 con contrato (bolsa de 100 h), SLA, proyecto y equipo. */
export async function projectFixture(h: Harness, code = 'acme'): Promise<ProjectFixture> {
  const admin = await h.user(['admin'], `${code}-admin`);
  const dm = await h.user(['delivery_manager'], `${code}-dm`);
  const pm = await h.user(['project_manager'], `${code}-pm`);
  const consultant = await h.user(['consultant'], `${code}-consultor`);
  const consultant2 = await h.user(['consultant'], `${code}-consultor2`);
  const outsider = await h.user(['consultant'], `${code}-ajeno`);
  const customer = await h.user(['client'], `${code}-cliente`);
  const finance = await h.user(['finance'], `${code}-finanzas`);
  const director = await h.user(['director'], `${code}-director`);

  const ok = <T extends { status: number }>(res: T, status = 201) => {
    expect(res.status).toBe(status);
    return res as T & { body: any };
  };

  const client = ok(
    await h.request('POST', '/clients', {
      token: admin.token,
      body: {
        code,
        name: `${code.toUpperCase()} S.A.`,
        timezone: 'America/Santiago',
        businessHours: { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' },
      },
    }),
  );
  const clientId = client.body.id as string;
  ok(
    await h.request('PUT', `/clients/${clientId}/managers`, {
      token: admin.token,
      body: { userIds: [dm.id] },
    }),
    200,
  );
  const contract = ok(
    await h.request('POST', `/clients/${clientId}/contracts`, {
      token: dm.token,
      body: {
        code: `${code}-ams`,
        name: 'AMS',
        type: 'hour_bank',
        startDate: '2026-01-01',
        currency: 'USD',
        hourBank: 100,
      },
    }),
  );
  const contractId = contract.body.id as string;
  ok(
    await h.request('PUT', `/contracts/${contractId}/sla-policies`, {
      token: dm.token,
      body: {
        policies: [
          {
            priority: 'P3',
            firstResponseMinutes: 240,
            resolutionMinutes: 2400,
            businessHoursOnly: false,
          },
        ],
      },
    }),
    200,
  );
  const project = ok(
    await h.request('POST', '/projects', {
      token: dm.token,
      body: { clientId, contractId, code: `${code}-p1`, name: 'Implementación IBP' },
    }),
  );
  const projectId = project.body.id as string;
  ok(
    await h.request('PUT', `/projects/${projectId}/members`, {
      token: dm.token,
      body: {
        members: [
          { userId: pm.id, role: 'pm' },
          { userId: consultant.id, role: 'consultant' },
          { userId: consultant2.id, role: 'consultant' },
          { userId: customer.id, role: 'client' },
        ],
      },
    }),
    200,
  );
  return {
    admin,
    dm,
    pm,
    consultant,
    consultant2,
    outsider,
    customer,
    finance,
    director,
    clientId,
    contractId,
    projectId,
  };
}
