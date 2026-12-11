import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  ROLES,
  ROLE_KEYS,
  can,
  canAccess,
  canManageUser,
  checkRoleChange,
  effectivePermissions,
  isInScope,
  scopeFor,
  type ActorContext,
} from './index.js';

const actor: ActorContext = { userId: 'u1', clientIds: ['c1'], projectIds: ['p1'] };

describe('definición de roles', () => {
  it('todos los roles usan solo permisos del catálogo', () => {
    for (const key of ROLE_KEYS) {
      for (const permission of Object.keys(ROLES[key].grants)) {
        expect(ALL_PERMISSIONS).toContain(permission);
      }
    }
  });

  it('Super Admin tiene todos los permisos', () => {
    expect(Object.keys(ROLES.super_admin.grants).sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
});

describe('información financiera', () => {
  const financial = ['rates:read', 'billing:manage', 'payments:record'] as const;

  it.each(['admin', 'project_manager', 'consultant', 'support_agent', 'client'] as const)(
    '%s no ve tarifas ni gestiona pagos',
    (role) => {
      for (const permission of financial) expect(can([role], permission)).toBe(false);
    },
  );

  it('solo Finanzas y Super Admin registran pagos', () => {
    const allowed = ROLE_KEYS.filter((r) => can([r], 'payments:record'));
    expect(allowed.sort()).toEqual(['finance', 'super_admin']);
  });

  it('el PM ve el estado de los hitos pero no los montos', () => {
    expect(scopeFor(['project_manager'], 'billing:read')).toBe('project');
    expect(can(['project_manager'], 'rates:read')).toBe(false);
  });
});

describe('cliente externo', () => {
  it('no ve comentarios internos ni detalle de horas', () => {
    expect(can(['client'], 'tickets:read-internal')).toBe(false);
    expect(can(['client'], 'time:read-team')).toBe(false);
    expect(scopeFor(['client'], 'time:read-summary')).toBe('project');
  });

  it('no tiene ningún permiso global', () => {
    expect(Object.values(ROLES.client.grants)).not.toContain('global');
  });
});

describe('combinación de roles', () => {
  it('toma el alcance más amplio', () => {
    const perms = effectivePermissions(['consultant', 'delivery_manager']);
    expect(perms['tickets:read']).toBe('client');
    expect(perms['tickets:assign']).toBe('client');
  });

  it('sin roles no hay permisos', () => {
    expect(effectivePermissions([])).toEqual({});
  });
});

describe('alcance', () => {
  it('global cubre todo', () => {
    expect(isInScope('global', actor, { projectId: 'otro' })).toBe(true);
  });

  it('project cubre solo proyectos donde es miembro', () => {
    expect(isInScope('project', actor, { projectId: 'p1' })).toBe(true);
    expect(isInScope('project', actor, { projectId: 'p2', clientId: 'c1' })).toBe(false);
  });

  it('client cubre los proyectos del cliente asignado', () => {
    expect(isInScope('client', actor, { projectId: 'p9', clientId: 'c1' })).toBe(true);
    expect(isInScope('client', actor, { projectId: 'p9', clientId: 'c2' })).toBe(false);
  });

  it('own cubre solo lo propio', () => {
    expect(isInScope('own', actor, { ownerId: 'u1' })).toBe(true);
    expect(isInScope('own', actor, { ownerId: 'u2', projectId: 'p1' })).toBe(false);
  });

  it('un consultor no ve tickets de proyectos ajenos', () => {
    expect(canAccess(['consultant'], 'tickets:read', actor, { projectId: 'p1' })).toBe(true);
    expect(canAccess(['consultant'], 'tickets:read', actor, { projectId: 'p2' })).toBe(false);
  });
});

describe('cambio de roles', () => {
  const base = {
    actorId: 'admin1',
    actorRoles: ['admin'] as const,
    targetId: 'u2',
    currentRoles: ['consultant'] as const,
    newRoles: ['project_manager'] as const,
    activeSuperAdminCount: 2,
  };

  it('un Administrador puede asignar roles comunes', () => {
    expect(checkRoleChange(base)).toBeNull();
  });

  it('nadie cambia sus propios roles', () => {
    expect(checkRoleChange({ ...base, actorRoles: ['super_admin'], targetId: 'admin1' })).toBe(
      'cannot_change_own_roles',
    );
  });

  it('un Administrador no puede crear Super Admins', () => {
    expect(checkRoleChange({ ...base, newRoles: ['super_admin'] })).toBe(
      'only_super_admin_manages_super_admin',
    );
  });

  it('un Administrador no puede quitar el rol Super Admin', () => {
    expect(
      checkRoleChange({ ...base, currentRoles: ['super_admin'], newRoles: ['consultant'] }),
    ).toBe('only_super_admin_manages_super_admin');
  });

  it('no se puede quitar el último Super Admin', () => {
    expect(
      checkRoleChange({
        ...base,
        actorRoles: ['super_admin'],
        currentRoles: ['super_admin'],
        newRoles: [],
        activeSuperAdminCount: 1,
      }),
    ).toBe('last_super_admin');
  });

  it('sin roles:assign no se puede', () => {
    expect(checkRoleChange({ ...base, actorRoles: ['director'] })).toBe('missing_permission');
  });
});

describe('gestión de usuarios', () => {
  it('un Administrador no puede gestionar a un Super Admin', () => {
    expect(canManageUser(['admin'], ['super_admin'])).toBe(false);
    expect(canManageUser(['admin'], ['consultant'])).toBe(true);
    expect(canManageUser(['super_admin'], ['super_admin'])).toBe(true);
    expect(canManageUser(['director'], ['consultant'])).toBe(false);
  });
});
