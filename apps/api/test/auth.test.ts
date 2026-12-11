import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOOTSTRAP_EMAIL, DOMAIN, Harness } from './harness.js';

describe('inicio de sesión con Microsoft Entra ID', () => {
  const h = new Harness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  it('sin token responde 401 en formato problem+json', async () => {
    const res = await h.request('GET', '/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('unauthorized');
    h.expectContract('getMe', res);
  });

  it('rechaza tokens firmados con otra llave', async () => {
    const token = await h.token(
      { oid: randomUUID(), email: BOOTSTRAP_EMAIL },
      { foreignKey: true },
    );
    expect((await h.request('GET', '/me', { token })).status).toBe(401);
  });

  it('rechaza tokens vencidos', async () => {
    const token = await h.token(
      { oid: randomUUID(), email: BOOTSTRAP_EMAIL },
      { expiresIn: '-5m' },
    );
    expect((await h.request('GET', '/me', { token })).status).toBe(401);
  });

  it('rechaza tokens emitidos para otra aplicación', async () => {
    const token = await h.token(
      { oid: randomUUID(), email: BOOTSTRAP_EMAIL },
      { audience: 'api://otra-app' },
    );
    expect((await h.request('GET', '/me', { token })).status).toBe(401);
  });

  it('rechaza cuentas de otro tenant aunque el emisor coincida', async () => {
    const token = await h.token(
      { oid: randomUUID(), email: BOOTSTRAP_EMAIL },
      { tenantId: '22222222-2222-4222-8222-222222222222' },
    );
    const res = await h.request('GET', '/me', { token });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('foreign_tenant');
  });

  it('una cuenta de Go no habilitada en go-track recibe 403 access_not_granted', async () => {
    const token = await h.token({ oid: randomUUID(), email: `nadie@${DOMAIN}` });
    const res = await h.request('GET', '/me', { token });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('access_not_granted');
    h.expectContract('getMe', res);
  });

  it('el correo de arranque se convierte en Super Admin en su primer inicio de sesión', async () => {
    const oid = randomUUID();
    const token = await h.token({ oid, email: BOOTSTRAP_EMAIL, name: 'Fundador' });
    const res = await h.request('GET', '/me', { token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: BOOTSTRAP_EMAIL,
      status: 'active',
      roles: ['super_admin'],
    });
    h.expectContract('getMe', res);

    // El segundo inicio de sesión reutiliza la misma cuenta.
    const again = await h.request('GET', '/me', { token });
    expect(again.body.id).toBe(res.body.id);
  });

  it('una persona invitada se activa en su primer inicio de sesión', async () => {
    const admin = await h.user(['admin']);
    const invited = await h.request('POST', '/users', {
      token: admin.token,
      body: {
        email: `Nueva.Persona@${DOMAIN.toUpperCase()}`,
        displayName: 'Nueva Persona',
        roles: ['consultant'],
      },
    });
    expect(invited.status).toBe(201);
    expect(invited.body).toMatchObject({ status: 'invited', email: `nueva.persona@${DOMAIN}` });

    const token = await h.token({ oid: randomUUID(), email: `nueva.persona@${DOMAIN}` });
    const me = await h.request('GET', '/me', { token });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: invited.body.id, status: 'active', roles: ['consultant'] });
    expect(me.body.lastLoginAt).not.toBeNull();

    const audit = await h.request('GET', `/audit-log?entityId=${invited.body.id}`, {
      token: admin.token,
    });
    expect(audit.body.data.map((e: { action: string }) => e.action)).toEqual([
      'user.activated',
      'user.invited',
    ]);
  });

  it('un usuario suspendido pierde el acceso de inmediato', async () => {
    const admin = await h.user(['admin']);
    const consultant = await h.user(['consultant']);
    expect((await h.request('GET', '/me', { token: consultant.token })).status).toBe(200);

    await h.request('PATCH', `/users/${consultant.id}`, {
      token: admin.token,
      body: { status: 'suspended' },
    });
    const res = await h.request('GET', '/me', { token: consultant.token });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('access_suspended');
  });
});
