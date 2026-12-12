import {
  isInScope,
  type Permission,
  type ResourceContext,
  type Scope,
  scopeFor,
} from '@go-track/auth';
import { type Column, inArray, or, sql, type SQL, eq } from 'drizzle-orm';
import { Problem } from '../common/problem.js';
import type { Principal } from './principal.js';

export function actorContext(principal: Principal) {
  return { userId: principal.id, clientIds: principal.clientIds, projectIds: principal.projectIds };
}

/** ¿El usuario tiene el permiso sobre este recurso? */
export function allows(
  principal: Principal,
  permission: Permission,
  resource: ResourceContext,
): boolean {
  const scope = scopeFor(principal.roles, permission);
  return scope !== null && isInScope(scope, actorContext(principal), resource);
}

/**
 * Exige poder ver el recurso. Si no puede, responde 404 para no revelar que existe.
 */
export function assertVisible(
  principal: Principal,
  permission: Permission,
  resource: ResourceContext,
  what = 'El recurso',
) {
  if (!allows(principal, permission, resource)) throw Problem.notFound(`${what} no existe`);
}

/** Exige un permiso sobre un recurso que el usuario ya puede ver: responde 403 si no lo tiene. */
export function assertAllowed(
  principal: Principal,
  permission: Permission,
  resource: ResourceContext,
) {
  if (!allows(principal, permission, resource)) {
    throw Problem.forbidden(
      'missing_permission',
      `Necesitas el permiso ${permission} sobre este recurso`,
    );
  }
}

/** Exige que el permiso tenga al menos cierto alcance (por ejemplo, editar un proyecto exige `project`). */
export function assertMinScope(principal: Principal, permission: Permission, minimum: Scope) {
  const order: Scope[] = ['own', 'project', 'client', 'global'];
  const scope = scopeFor(principal.roles, permission);
  if (!scope || order.indexOf(scope) < order.indexOf(minimum)) {
    throw Problem.forbidden(
      'missing_permission',
      `Necesitas el permiso ${permission} con alcance ${minimum}`,
    );
  }
}

export interface ScopeColumns {
  clientId?: Column;
  projectId?: Column;
  /** Columnas que identifican al dueño del registro (solicitante, responsable…). */
  owners?: Column[];
}

const NONE = sql`false`;

function anyOf(column: Column | undefined, ids: string[]): SQL | undefined {
  if (!column || !ids.length) return undefined;
  return inArray(column, ids);
}

/**
 * Condición SQL que limita una consulta al alcance del usuario.
 * `undefined` significa sin restricción (alcance global).
 */
export function scopeCondition(
  principal: Principal,
  permission: Permission,
  columns: ScopeColumns,
): SQL | undefined {
  const scope = scopeFor(principal.roles, permission);
  if (!scope) return NONE;
  if (scope === 'global') return undefined;

  const owns = (columns.owners ?? []).map((column) => eq(column, principal.id));
  const project = anyOf(columns.projectId, principal.projectIds);
  const client = anyOf(columns.clientId, principal.clientIds);

  const parts: (SQL | undefined)[] =
    scope === 'client'
      ? [client, project, ...owns]
      : scope === 'project'
        ? [project, ...owns]
        : owns;
  const defined = parts.filter((p): p is SQL => p !== undefined);
  return defined.length ? or(...defined) : NONE;
}

/**
 * Permisos sobre un recurso a nivel de cliente (cliente, contrato, SLA):
 * alcance `client` cubre sus clientes y los de sus proyectos; `project`, los de sus proyectos.
 */
export function allowsOnClient(
  principal: Principal,
  permission: Permission,
  clientId: string,
): boolean {
  const scope = scopeFor(principal.roles, permission);
  if (scope === 'global') return true;
  if (scope === 'client')
    return principal.clientIds.includes(clientId) || principal.projectClientIds.includes(clientId);
  if (scope === 'project') return principal.projectClientIds.includes(clientId);
  return false;
}
