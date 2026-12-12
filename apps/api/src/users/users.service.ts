import {
  canManageUser,
  checkRoleChange,
  can,
  type RoleChangeDenial,
  type RoleKey,
} from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import {
  clientManagers,
  type Database,
  idempotencyKeys,
  projectMembers,
  projects,
  newId,
  userRoles,
  users,
  type UserRow,
} from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, asc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import type { VerifiedIdentity } from '../auth/token-verifier.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DB } from '../database/database.module.js';

type UserDto = Schema<'User'>;
type UserStatus = Schema<'UserStatus'>;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Database | Tx;

export interface UserWithVersion {
  user: UserDto;
  etag: string;
}

export interface ListUsersQuery {
  limit: number;
  cursor?: string;
  status?: UserStatus;
  role?: RoleKey;
  q?: string;
}

/** Cada cuánto se actualiza la fecha de último acceso (evita escribir en cada request). */
const LAST_LOGIN_REFRESH_MS = 5 * 60 * 1000;
/** Serializa los cambios que afectan a Super Admins para no quedar nunca sin uno. */
const SUPER_ADMIN_LOCK = sql`select pg_advisory_xact_lock(hashtext('go-track:super-admins'))`;

@Injectable()
export class UsersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---------------------------------------------------------------------------
  // Inicio de sesión
  // ---------------------------------------------------------------------------

  /**
   * Segunda llave de acceso: la identidad de Microsoft ya fue verificada; ahora se comprueba
   * que la persona esté habilitada en go-track.
   */
  async resolveLogin(identity: VerifiedIdentity, ip: string): Promise<Principal> {
    let row = await this.findForLogin(identity);

    if (!row) {
      if (!this.config.BOOTSTRAP_SUPER_ADMIN_EMAILS.includes(identity.email)) {
        throw Problem.forbidden(
          'access_not_granted',
          'Tu cuenta de Go no está habilitada en go-track. Pide acceso a un administrador.',
        );
      }
      row = await this.bootstrapSuperAdmin(identity, ip);
    }

    if (row.status === 'suspended') {
      throw Problem.forbidden('access_suspended', 'Tu acceso a go-track está suspendido.');
    }
    if (row.status === 'deactivated') {
      throw Problem.forbidden('access_deactivated', 'Tu acceso a go-track fue desactivado.');
    }

    if (row.status === 'invited' || !row.entraOid) {
      row = await this.activate(row, identity, ip);
    } else if (!row.lastLoginAt || Date.now() - row.lastLoginAt.getTime() > LAST_LOGIN_REFRESH_MS) {
      await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, row.id));
    }

    return this.principalFor(row);
  }

  /** Identidad con roles y alcance de un usuario ya autenticado (por Entra o por WhatsApp). */
  async principalFor(row: Pick<UserRow, 'id' | 'email' | 'displayName'>): Promise<Principal> {
    const roles = await this.rolesOf(this.db, row.id);
    const memberships = await this.db
      .select({ projectId: projectMembers.projectId, clientId: projects.clientId })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .where(eq(projectMembers.userId, row.id));
    const managed = await this.db
      .select({ clientId: clientManagers.clientId })
      .from(clientManagers)
      .where(eq(clientManagers.userId, row.id));
    return {
      id: row.id,
      email: row.email,
      displayName: row.displayName,
      roles,
      clientIds: managed.map((m) => m.clientId),
      projectIds: memberships.map((m) => m.projectId),
      projectClientIds: [...new Set(memberships.map((m) => m.clientId))],
    };
  }

  private async findForLogin(identity: VerifiedIdentity): Promise<UserRow | undefined> {
    const [byOid] = await this.db.select().from(users).where(eq(users.entraOid, identity.oid));
    if (byOid) return byOid;
    // Invitado que aún no ha entrado: se encuentra por correo y se vincula a su cuenta Microsoft.
    const [byEmail] = await this.db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${identity.email}`, isNull(users.entraOid)));
    return byEmail;
  }

  private async activate(row: UserRow, identity: VerifiedIdentity, ip: string): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(users)
        .set({
          entraOid: identity.oid,
          status: 'active',
          lastLoginAt: new Date(),
          updatedAt: new Date(),
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, row.id))
        .returning();
      await this.audit.record(
        {
          actorId: row.id,
          action: 'user.activated',
          entityType: 'user',
          entityId: row.id,
          before: { status: row.status },
          after: { status: 'active' },
          ip,
        },
        tx,
      );
      return updated!;
    });
  }

  private async bootstrapSuperAdmin(identity: VerifiedIdentity, ip: string): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      const id = newId();
      const [row] = await tx
        .insert(users)
        .values({
          id,
          entraOid: identity.oid,
          email: identity.email,
          displayName: identity.name,
          status: 'active',
          lastLoginAt: new Date(),
        })
        .returning();
      await tx.insert(userRoles).values({ userId: id, role: 'super_admin' });
      await this.audit.record(
        {
          actorId: id,
          action: 'user.bootstrapped',
          entityType: 'user',
          entityId: id,
          after: { email: identity.email, roles: ['super_admin'] },
          ip,
        },
        tx,
      );
      return row!;
    });
  }

  // ---------------------------------------------------------------------------
  // Consulta
  // ---------------------------------------------------------------------------

  async list(query: ListUsersQuery) {
    const filters: SQL[] = [];
    if (query.status) filters.push(eq(users.status, query.status));
    if (query.q) {
      const term = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      filters.push(or(ilike(users.displayName, term), ilike(users.email, term))!);
    }
    if (query.role) {
      filters.push(
        inArray(
          users.id,
          this.db
            .select({ id: userRoles.userId })
            .from(userRoles)
            .where(eq(userRoles.role, query.role)),
        ),
      );
    }
    const after = decodeCursor(query.cursor);
    if (after) filters.push(gt(users.id, after));

    const rows = await this.db
      .select()
      .from(users)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(asc(users.id))
      .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    const roles = await this.rolesByUser(
      this.db,
      page.map((r) => r.id),
    );
    return {
      data: page.map((row) => toDto(row, roles.get(row.id) ?? [])),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }

  async get(id: string): Promise<UserWithVersion> {
    const row = await this.findById(this.db, id);
    if (!row) throw Problem.notFound('El usuario no existe');
    const roles = await this.rolesOf(this.db, id);
    return { user: toDto(row, roles), etag: etagOf(row) };
  }

  // ---------------------------------------------------------------------------
  // Invitar
  // ---------------------------------------------------------------------------

  async invite(
    actor: Principal,
    body: Schema<'InviteUserRequest'>,
    idempotencyKey: string | undefined,
    ip: string,
  ): Promise<{ status: number; body: UserDto }> {
    const email = body.email.trim().toLowerCase();
    const roles = [...new Set(body.roles ?? [])];
    const requestHash = hash({ email, displayName: body.displayName, roles: [...roles].sort() });

    if (idempotencyKey) {
      const previous = await this.findIdempotent(actor.id, idempotencyKey);
      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw Problem.conflict(
            'idempotency_key_reused',
            'La clave Idempotency-Key ya se usó con otros datos',
          );
        }
        return { status: previous.responseStatus, body: previous.responseBody as UserDto };
      }
    }

    const domain = email.split('@')[1] ?? '';
    if (!this.config.ALLOWED_EMAIL_DOMAINS.includes(domain)) {
      throw new Problem(
        400,
        'email_domain_not_allowed',
        'Dominio no permitido',
        `Solo se pueden invitar correos de: ${this.config.ALLOWED_EMAIL_DOMAINS.join(', ')}`,
        [{ path: 'body.email', message: 'Dominio no permitido' }],
      );
    }

    if (roles.length) {
      if (!can(actor.roles, 'roles:assign')) {
        throw Problem.forbidden('missing_permission', 'No tienes permiso para asignar roles');
      }
      if (roles.includes('super_admin') && !actor.roles.includes('super_admin')) {
        throw Problem.forbidden(
          'only_super_admin_manages_super_admin',
          'Solo un Super Admin puede asignar el rol Super Admin',
        );
      }
    }

    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    if (existing) throw Problem.conflict('user_exists', 'Ya existe un usuario con ese correo');

    try {
      return await this.db.transaction(async (tx) => {
        const id = newId();
        const [row] = await tx
          .insert(users)
          .values({ id, email, displayName: body.displayName.trim(), status: 'invited' })
          .returning();
        if (roles.length) {
          await tx
            .insert(userRoles)
            .values(roles.map((role) => ({ userId: id, role, grantedBy: actor.id })));
        }
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'user.invited',
            entityType: 'user',
            entityId: id,
            after: { email, displayName: row!.displayName, roles },
            ip,
          },
          tx,
        );
        const dto = toDto(row!, sortRoles(roles));
        if (idempotencyKey) {
          await tx.insert(idempotencyKeys).values({
            userId: actor.id,
            key: idempotencyKey,
            requestHash,
            responseStatus: 201,
            responseBody: dto,
          });
        }
        return { status: 201, body: dto };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_lower_idx')) {
        throw Problem.conflict('user_exists', 'Ya existe un usuario con ese correo');
      }
      if (isUniqueViolation(error, 'idempotency_keys_user_id_key_pk')) {
        throw Problem.conflict('idempotency_in_progress', 'Ya se está procesando esta solicitud');
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Actualizar
  // ---------------------------------------------------------------------------

  async update(
    actor: Principal,
    id: string,
    body: Schema<'UpdateUserRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ): Promise<UserWithVersion> {
    return this.db.transaction(async (tx) => {
      const changesStatus = body.status !== undefined;
      if (changesStatus) await tx.execute(SUPER_ADMIN_LOCK);

      const row = await this.findById(tx, id, true);
      if (!row) throw Problem.notFound('El usuario no existe');
      checkIfMatch(row, ifMatch);
      const roles = await this.rolesOf(tx, id);

      if (!canManageUser(actor.roles, roles)) {
        throw Problem.forbidden(
          'only_super_admin_manages_super_admin',
          'Solo un Super Admin puede modificar a otro Super Admin',
        );
      }

      const changes: Partial<UserRow> = {};
      if (body.displayName !== undefined && body.displayName.trim() !== row.displayName) {
        changes.displayName = body.displayName.trim();
      }
      if (changesStatus) {
        if (actor.id === id) {
          throw Problem.forbidden('cannot_change_own_status', 'No puedes cambiar tu propio estado');
        }
        // Quien nunca entró vuelve a quedar como invitado.
        const next: UserStatus =
          body.status === 'active' && !row.entraOid ? 'invited' : body.status!;
        if (next !== row.status) {
          const losesAccess = next === 'suspended' || next === 'deactivated';
          if (
            losesAccess &&
            roles.includes('super_admin') &&
            (await this.superAdminCount(tx)) <= 1
          ) {
            throw Problem.conflict(
              'last_super_admin',
              'No se puede dejar la plataforma sin Super Admin',
            );
          }
          changes.status = next;
        }
      }

      if (!Object.keys(changes).length) return { user: toDto(row, roles), etag: etagOf(row) };

      const [updated] = await tx
        .update(users)
        .set({ ...changes, updatedAt: new Date(), version: sql`${users.version} + 1` })
        .where(eq(users.id, id))
        .returning();

      await this.audit.record(
        {
          actorId: actor.id,
          action: changes.status ? 'user.status_changed' : 'user.updated',
          entityType: 'user',
          entityId: id,
          before: pick(row, Object.keys(changes)),
          after: changes,
          ip,
        },
        tx,
      );
      return { user: toDto(updated!, roles), etag: etagOf(updated!) };
    });
  }

  // ---------------------------------------------------------------------------
  // Roles
  // ---------------------------------------------------------------------------

  async setRoles(
    actor: Principal,
    id: string,
    newRoles: RoleKey[],
    ifMatch: string | undefined,
    ip: string,
  ): Promise<UserWithVersion> {
    const target = sortRoles([...new Set(newRoles)]);

    return this.db.transaction(async (tx) => {
      await tx.execute(SUPER_ADMIN_LOCK);
      const row = await this.findById(tx, id, true);
      if (!row) throw Problem.notFound('El usuario no existe');
      checkIfMatch(row, ifMatch);
      const current = await this.rolesOf(tx, id);

      if (current.includes('super_admin') && !actor.roles.includes('super_admin')) {
        throw Problem.forbidden(
          'only_super_admin_manages_super_admin',
          'Solo un Super Admin puede modificar a otro Super Admin',
        );
      }

      const denial = checkRoleChange({
        actorId: actor.id,
        actorRoles: actor.roles,
        targetId: id,
        currentRoles: current,
        newRoles: target,
        activeSuperAdminCount: await this.superAdminCount(tx),
      });
      if (denial) throw roleDenialProblem(denial);

      if (sameRoles(current, target)) return { user: toDto(row, current), etag: etagOf(row) };

      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      if (target.length) {
        await tx
          .insert(userRoles)
          .values(target.map((role) => ({ userId: id, role, grantedBy: actor.id })));
      }
      const [updated] = await tx
        .update(users)
        .set({ updatedAt: new Date(), version: sql`${users.version} + 1` })
        .where(eq(users.id, id))
        .returning();

      await this.audit.record(
        {
          actorId: actor.id,
          action: 'user.roles_changed',
          entityType: 'user',
          entityId: id,
          before: { roles: current },
          after: { roles: target },
          ip,
        },
        tx,
      );
      return { user: toDto(updated!, target), etag: etagOf(updated!) };
    });
  }

  // ---------------------------------------------------------------------------
  // Auxiliares
  // ---------------------------------------------------------------------------

  private async findById(executor: Executor, id: string, forUpdate = false) {
    const query = executor.select().from(users).where(eq(users.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;
    return row;
  }

  private async rolesOf(executor: Executor, userId: string): Promise<RoleKey[]> {
    const rows = await executor
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    return sortRoles(rows.map((r) => r.role));
  }

  private async rolesByUser(executor: Executor, ids: string[]): Promise<Map<string, RoleKey[]>> {
    const map = new Map<string, RoleKey[]>();
    if (!ids.length) return map;
    const rows = await executor
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(inArray(userRoles.userId, ids));
    for (const { userId, role } of rows) map.set(userId, [...(map.get(userId) ?? []), role]);
    for (const [key, value] of map) map.set(key, sortRoles(value));
    return map;
  }

  /** Super Admins que conservan acceso (activos o invitados). */
  private async superAdminCount(executor: Executor): Promise<number> {
    const [result] = await executor
      .select({ count: sql<number>`count(*)::int` })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.role, 'super_admin'), inArray(users.status, ['active', 'invited'])));
    return result?.count ?? 0;
  }

  private async findIdempotent(userId: string, key: string) {
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
    return row;
  }
}

// -----------------------------------------------------------------------------

const ROLE_ORDER: RoleKey[] = [
  'super_admin',
  'admin',
  'director',
  'finance',
  'delivery_manager',
  'project_manager',
  'consultant',
  'support_agent',
  'client',
];

function sortRoles(roles: RoleKey[]): RoleKey[] {
  return [...roles].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
}

function sameRoles(a: RoleKey[], b: RoleKey[]): boolean {
  return a.length === b.length && a.every((role, i) => role === b[i]);
}

export function toDto(row: UserRow, roles: RoleKey[]): UserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    status: row.status,
    roles,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function etagOf(row: Pick<UserRow, 'version'>): string {
  return `"${row.version}"`;
}

function checkIfMatch(row: UserRow, ifMatch: string | undefined): void {
  if (!ifMatch || ifMatch.trim() === '*') return;
  const accepted = ifMatch.split(',').map((tag) => tag.trim().replace(/^W\//, ''));
  if (!accepted.includes(etagOf(row))) throw Problem.preconditionFailed();
}

function roleDenialProblem(denial: RoleChangeDenial): Problem {
  switch (denial) {
    case 'missing_permission':
      return Problem.forbidden(denial, 'No tienes permiso para asignar roles');
    case 'cannot_change_own_roles':
      return Problem.forbidden(denial, 'No puedes cambiar tus propios roles');
    case 'only_super_admin_manages_super_admin':
      return Problem.forbidden(denial, 'Solo un Super Admin puede dar o quitar el rol Super Admin');
    case 'last_super_admin':
      return Problem.conflict(denial, 'No se puede dejar la plataforma sin Super Admin');
  }
}

function pick(row: UserRow, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, row[key as keyof UserRow]]));
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (error as { cause?: unknown })?.cause ?? error;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as { code?: string }).code === '23505' &&
    (cause as { constraint?: string }).constraint === constraint
  );
}
