import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOMAIN, Harness, type TestUser } from './harness.js';

describe('usuarios y roles', () => {
  const h = new Harness();
  let superAdmin: TestUser;
  let admin: TestUser;
  let director: TestUser;
  let consultant: TestUser;

  beforeAll(async () => {
    await h.start();
    superAdmin = await h.user(['super_admin'], 'super');
    admin = await h.user(['admin'], 'admin');
    director = await h.user(['director'], 'director');
    consultant = await h.user(['consultant'], 'consultor');
  });
  afterAll(() => h.stop());

  const invite = (token: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    h.request('POST', '/users', { token, body, ...(headers ? { headers } : {}) });

  describe('permisos', () => {
    it('un consultor no puede ver el directorio de usuarios', async () => {
      const res = await h.request('GET', '/users', { token: consultant.token });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('missing_permission');
      h.expectContract('listUsers', res);
    });

    it('un consultor no puede invitar usuarios', async () => {
      const res = await invite(consultant.token, { email: `x@${DOMAIN}`, displayName: 'X' });
      expect(res.status).toBe(403);
    });

    it('un director ve usuarios pero no puede invitar ni asignar roles', async () => {
      expect((await h.request('GET', '/users', { token: director.token })).status).toBe(200);
      expect(
        (await invite(director.token, { email: `y@${DOMAIN}`, displayName: 'Y' })).status,
      ).toBe(403);
      const res = await h.request('PUT', `/users/${consultant.id}/roles`, {
        token: director.token,
        body: { roles: ['project_manager'] },
      });
      expect(res.status).toBe(403);
    });

    it('un consultor no puede ver la auditoría', async () => {
      expect((await h.request('GET', '/audit-log', { token: consultant.token })).status).toBe(403);
    });

    it('cada usuario ve sus permisos efectivos', async () => {
      const res = await h.request('GET', '/me/permissions', { token: consultant.token });
      expect(res.status).toBe(200);
      h.expectContract('getMyPermissions', res);
      expect(res.body.roles).toEqual(['consultant']);
      const permissions = res.body.permissions.map((g: { permission: string }) => g.permission);
      expect(permissions).toContain('tickets:work');
      expect(permissions).not.toContain('rates:read');
    });

    it('cualquier usuario autenticado puede ver el catálogo de roles', async () => {
      const res = await h.request('GET', '/roles', { token: consultant.token });
      expect(res.status).toBe(200);
      h.expectContract('listRoles', res);
      expect(res.body.data).toHaveLength(9);
    });
  });

  describe('invitar', () => {
    it('invita, responde 201 con Location y lo registra en la auditoría', async () => {
      const res = await invite(admin.token, {
        email: `pm.uno@${DOMAIN}`,
        displayName: 'PM Uno',
        roles: ['project_manager'],
      });
      expect(res.status).toBe(201);
      h.expectContract('inviteUser', res);
      expect(res.headers.location).toBe(`/api/v1/users/${res.body.id}`);
      expect(res.body).toMatchObject({
        status: 'invited',
        roles: ['project_manager'],
        lastLoginAt: null,
      });

      const audit = await h.request('GET', `/audit-log?entityId=${res.body.id}`, {
        token: superAdmin.token,
      });
      expect(audit.body.data[0]).toMatchObject({ action: 'user.invited', actorId: admin.id });
      h.expectContract('listAuditLog', audit);
    });

    it('rechaza correos fuera del dominio de Go', async () => {
      const res = await invite(admin.token, { email: 'alguien@gmail.com', displayName: 'Externo' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('email_domain_not_allowed');
      h.expectContract('inviteUser', res);
    });

    it('rechaza correos duplicados sin importar mayúsculas', async () => {
      await invite(admin.token, { email: `dup@${DOMAIN}`, displayName: 'Dup' });
      const res = await invite(admin.token, { email: `DUP@${DOMAIN}`, displayName: 'Dup 2' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('user_exists');
    });

    it('un Administrador no puede invitar a un Super Admin', async () => {
      const res = await invite(admin.token, {
        email: `sa2@${DOMAIN}`,
        displayName: 'SA',
        roles: ['super_admin'],
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('only_super_admin_manages_super_admin');
    });

    it('valida el cuerpo contra el contrato', async () => {
      const res = await invite(admin.token, {
        email: 'no-es-correo',
        roles: ['jefe'],
        extra: true,
      });
      expect(res.status).toBe(400);
      h.expectContract('inviteUser', res);
      const paths = res.body.errors.map((e: { path: string }) => e.path);
      expect(paths).toEqual(
        expect.arrayContaining(['body.displayName', 'body.email', 'body.roles.0', 'body.extra']),
      );
    });

    it('con Idempotency-Key un reintento no duplica la invitación', async () => {
      const body = { email: `idem@${DOMAIN}`, displayName: 'Idem' };
      const headers = { 'idempotency-key': 'invite-idem-0001' };
      const first = await invite(admin.token, body, headers);
      const retry = await invite(admin.token, body, headers);
      expect(first.status).toBe(201);
      expect(retry.status).toBe(201);
      expect(retry.body.id).toBe(first.body.id);

      const reused = await invite(admin.token, { ...body, displayName: 'Otro' }, headers);
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe('idempotency_key_reused');
    });
  });

  describe('listar', () => {
    it('pagina con cursor y filtra por rol y texto', async () => {
      const first = await h.request('GET', '/users?limit=2', { token: admin.token });
      expect(first.status).toBe(200);
      h.expectContract('listUsers', first);
      expect(first.body.data).toHaveLength(2);
      expect(first.body.nextCursor).toBeTruthy();

      const second = await h.request('GET', `/users?limit=2&cursor=${first.body.nextCursor}`, {
        token: admin.token,
      });
      expect(second.body.data[0].id).not.toBe(first.body.data[0].id);

      const directors = await h.request('GET', '/users?role=director', { token: admin.token });
      expect(directors.body.data.map((u: { id: string }) => u.id)).toEqual([director.id]);

      const search = await h.request('GET', '/users?q=consult', { token: admin.token });
      expect(search.body.data.map((u: { id: string }) => u.id)).toEqual([consultant.id]);
    });

    it('rechaza parámetros fuera del contrato', async () => {
      const res = await h.request('GET', '/users?limit=500&status=jefe', { token: admin.token });
      expect(res.status).toBe(400);
      expect(res.body.errors.map((e: { path: string }) => e.path)).toEqual(
        expect.arrayContaining(['query.limit', 'query.status']),
      );
    });

    it('rechaza cursores manipulados', async () => {
      const res = await h.request('GET', '/users?cursor=basura', { token: admin.token });
      expect(res.status).toBe(400);
    });
  });

  describe('actualizar y control de concurrencia', () => {
    it('devuelve ETag y rechaza cambios sobre una versión vieja (412)', async () => {
      const target = await h.user(['consultant']);
      const read = await h.request('GET', `/users/${target.id}`, { token: admin.token });
      h.expectContract('getUser', read);
      const etag = read.headers.etag as string;
      expect(etag).toBeTruthy();

      const ok = await h.request('PATCH', `/users/${target.id}`, {
        token: admin.token,
        body: { displayName: 'Nombre nuevo' },
        headers: { 'if-match': etag },
      });
      expect(ok.status).toBe(200);
      h.expectContract('updateUser', ok);
      expect(ok.headers.etag).not.toBe(etag);

      const stale = await h.request('PATCH', `/users/${target.id}`, {
        token: admin.token,
        body: { displayName: 'Otro nombre' },
        headers: { 'if-match': etag },
      });
      expect(stale.status).toBe(412);
      h.expectContract('updateUser', stale);
    });

    it('nadie puede cambiar su propio estado', async () => {
      const res = await h.request('PATCH', `/users/${admin.id}`, {
        token: admin.token,
        body: { status: 'deactivated' },
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('cannot_change_own_status');
    });

    it('un Administrador no puede suspender a un Super Admin', async () => {
      const res = await h.request('PATCH', `/users/${superAdmin.id}`, {
        token: admin.token,
        body: { status: 'suspended' },
      });
      expect(res.status).toBe(403);
    });

    it('rechaza un cuerpo vacío', async () => {
      const res = await h.request('PATCH', `/users/${consultant.id}`, {
        token: admin.token,
        body: {},
      });
      expect(res.status).toBe(400);
    });

    it('responde 404 para un usuario inexistente', async () => {
      const res = await h.request('GET', '/users/0190f0f0-0000-7000-8000-000000000000', {
        token: admin.token,
      });
      expect(res.status).toBe(404);
      h.expectContract('getUser', res);
    });
  });

  describe('asignar roles', () => {
    it('un Administrador asigna roles y queda auditado', async () => {
      const target = await h.user(['consultant']);
      const res = await h.request('PUT', `/users/${target.id}/roles`, {
        token: admin.token,
        body: { roles: ['project_manager', 'consultant'] },
      });
      expect(res.status).toBe(200);
      h.expectContract('setUserRoles', res);
      expect(res.body.roles).toEqual(['project_manager', 'consultant']);

      const audit = await h.request('GET', `/audit-log?entityId=${target.id}`, {
        token: superAdmin.token,
      });
      expect(audit.body.data[0]).toMatchObject({
        action: 'user.roles_changed',
        before: { roles: ['consultant'] },
        after: { roles: ['project_manager', 'consultant'] },
      });

      // El cambio se aplica de inmediato a los permisos del usuario.
      const perms = await h.request('GET', '/me/permissions', { token: target.token });
      expect(perms.body.roles).toEqual(['project_manager', 'consultant']);
    });

    it('nadie cambia sus propios roles', async () => {
      const res = await h.request('PUT', `/users/${admin.id}/roles`, {
        token: admin.token,
        body: { roles: ['director'] },
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('cannot_change_own_roles');
    });

    it('un Administrador no puede dar el rol Super Admin', async () => {
      const res = await h.request('PUT', `/users/${consultant.id}/roles`, {
        token: admin.token,
        body: { roles: ['super_admin'] },
      });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('only_super_admin_manages_super_admin');
    });

    it('un Super Admin puede quitar el rol a otro Super Admin; un Administrador no', async () => {
      const other = await h.user(['super_admin'], 'otro-super');
      const byAdmin = await h.request('PUT', `/users/${other.id}/roles`, {
        token: admin.token,
        body: { roles: [] },
      });
      expect(byAdmin.status).toBe(403);
      expect(byAdmin.body.code).toBe('only_super_admin_manages_super_admin');

      const bySuper = await h.request('PUT', `/users/${other.id}/roles`, {
        token: superAdmin.token,
        body: { roles: [] },
      });
      expect(bySuper.status).toBe(200);
      expect(bySuper.body.roles).toEqual([]);
    });
  });
});
