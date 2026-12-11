import { ALL_PERMISSIONS, type Permission, type Scope, widestScope } from './permissions.js';
import { ROLES, type RoleKey } from './roles.js';

/** Permisos efectivos: para cada permiso concedido, el alcance más amplio entre los roles. */
export type EffectivePermissions = Partial<Record<Permission, Scope>>;

export function effectivePermissions(roles: readonly RoleKey[]): EffectivePermissions {
  const result: EffectivePermissions = {};
  for (const role of roles) {
    const grants = ROLES[role]?.grants ?? {};
    for (const permission of ALL_PERMISSIONS) {
      const scope = grants[permission];
      if (!scope) continue;
      const current = result[permission];
      result[permission] = current ? widestScope(current, scope) : scope;
    }
  }
  return result;
}

export function scopeFor(roles: readonly RoleKey[], permission: Permission): Scope | null {
  return effectivePermissions(roles)[permission] ?? null;
}

export function can(roles: readonly RoleKey[], permission: Permission): boolean {
  return scopeFor(roles, permission) !== null;
}

/** Lo que el actor tiene asignado: sus clientes (como Delivery Manager) y sus proyectos. */
export interface ActorContext {
  userId: string;
  clientIds: readonly string[];
  projectIds: readonly string[];
}

/** A quién pertenece el recurso que se quiere leer o modificar. */
export interface ResourceContext {
  ownerId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
}

/**
 * ¿El alcance concedido cubre este recurso?
 * Un alcance mayor también cubre lo que cubren los menores
 * (por ejemplo, alcance `client` cubre los proyectos de ese cliente y los registros propios).
 */
export function isInScope(scope: Scope, actor: ActorContext, resource: ResourceContext): boolean {
  if (scope === 'global') return true;

  const owns = resource.ownerId != null && resource.ownerId === actor.userId;
  const inProject = resource.projectId != null && actor.projectIds.includes(resource.projectId);
  const inClient = resource.clientId != null && actor.clientIds.includes(resource.clientId);

  switch (scope) {
    case 'client':
      return inClient || inProject || owns;
    case 'project':
      return inProject || owns;
    case 'own':
      return owns;
  }
}

/** Permiso + alcance en una sola verificación. */
export function canAccess(
  roles: readonly RoleKey[],
  permission: Permission,
  actor: ActorContext,
  resource: ResourceContext,
): boolean {
  const scope = scopeFor(roles, permission);
  return scope !== null && isInScope(scope, actor, resource);
}

export type RoleChangeDenial =
  | 'missing_permission'
  | 'cannot_change_own_roles'
  | 'only_super_admin_manages_super_admin'
  | 'last_super_admin';

export interface RoleChangeRequest {
  actorId: string;
  actorRoles: readonly RoleKey[];
  targetId: string;
  currentRoles: readonly RoleKey[];
  newRoles: readonly RoleKey[];
  /** Cantidad de Super Admins activos en la plataforma, incluido el destino si lo es. */
  activeSuperAdminCount: number;
}

/**
 * Reglas para cambiar los roles de un usuario:
 * - se necesita `roles:assign`;
 * - nadie puede cambiar sus propios roles;
 * - solo un Super Admin puede dar o quitar el rol Super Admin;
 * - no se puede quitar el último Super Admin activo.
 */
export function checkRoleChange(req: RoleChangeRequest): RoleChangeDenial | null {
  if (!can(req.actorRoles, 'roles:assign')) return 'missing_permission';
  if (req.actorId === req.targetId) return 'cannot_change_own_roles';

  const hadSuper = req.currentRoles.includes('super_admin');
  const willHaveSuper = req.newRoles.includes('super_admin');
  if (hadSuper !== willHaveSuper && !req.actorRoles.includes('super_admin')) {
    return 'only_super_admin_manages_super_admin';
  }
  if (hadSuper && !willHaveSuper && req.activeSuperAdminCount <= 1) {
    return 'last_super_admin';
  }
  return null;
}

/**
 * Un Administrador no puede modificar el estado de un Super Admin
 * (suspenderlo, desactivarlo o editarlo): solo otro Super Admin puede.
 */
export function canManageUser(
  actorRoles: readonly RoleKey[],
  targetRoles: readonly RoleKey[],
): boolean {
  if (!can(actorRoles, 'users:manage')) return false;
  if (targetRoles.includes('super_admin') && !actorRoles.includes('super_admin')) return false;
  return true;
}
