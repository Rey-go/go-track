import { type RoleKey, scopeFor } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import {
  type BusinessHours,
  clientHolidays,
  clientManagers,
  clients,
  type ClientRow,
  type Database,
  newId,
  userRoles,
  users,
} from '@go-track/db';
import { type Calendar, DEFAULT_BUSINESS_HOURS, isValidTimezone } from '@go-track/sla';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { assertAllowed, assertMinScope } from '../auth/scope.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { checkIfMatch, etagOf } from '../common/versioning.js';
import { DB } from '../database/database.module.js';

type ClientDto = Schema<'Client'>;

@Injectable()
export class ClientsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Clientes visibles: todos (global), los asignados y los de sus proyectos (client),
   * o solo los de sus proyectos (project). `undefined` = todos.
   */
  private visibleIds(principal: Principal): string[] | undefined {
    const scope = scopeFor(principal.roles, 'clients:read');
    if (scope === 'global') return undefined;
    if (scope === 'client')
      return [...new Set([...principal.clientIds, ...principal.projectClientIds])];
    if (scope === 'project') return principal.projectClientIds;
    return [];
  }

  private visibleCondition(principal: Principal): SQL | undefined {
    const ids = this.visibleIds(principal);
    if (ids === undefined) return undefined;
    return ids.length ? inArray(clients.id, ids) : sql`false`;
  }

  canSee(principal: Principal, clientId: string): boolean {
    const ids = this.visibleIds(principal);
    return ids === undefined || ids.includes(clientId);
  }

  async list(
    principal: Principal,
    query: { limit: number; cursor?: string; status?: 'active' | 'inactive'; q?: string },
  ) {
    const filters: SQL[] = [];
    const visible = this.visibleCondition(principal);
    if (visible) filters.push(visible);
    if (query.status) filters.push(eq(clients.status, query.status));
    if (query.q) {
      const term = `%${escapeLike(query.q)}%`;
      filters.push(or(ilike(clients.name, term), ilike(clients.code, term))!);
    }
    const after = decodeCursor(query.cursor);
    if (after) filters.push(gt(clients.id, after));

    const rows = await this.db
      .select()
      .from(clients)
      .where(and(...filters))
      .orderBy(asc(clients.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const managers = await this.managersOf(page.map((r) => r.id));
    return {
      data: page.map((row) => toClientDto(row, managers.get(row.id) ?? [])),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }

  async get(principal: Principal, id: string) {
    const row = await this.find(id);
    if (!row || !this.canSee(principal, id)) throw Problem.notFound('El cliente no existe');
    const managers = await this.managersOf([id]);
    return { client: toClientDto(row, managers.get(id) ?? []), etag: etagOf(row) };
  }

  async create(
    principal: Principal,
    body: Schema<'CreateClientRequest'>,
    ip: string,
  ): Promise<ClientDto> {
    assertMinScope(principal, 'clients:manage', 'global');
    validateTimezone(body.timezone);
    const hours = validateHours(body.businessHours ?? DEFAULT_BUSINESS_HOURS);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(clients)
          .values({
            id: newId(),
            code: body.code.toUpperCase(),
            name: body.name.trim(),
            country: body.country?.toUpperCase() ?? null,
            timezone: body.timezone,
            businessHours: hours,
          })
          .returning();
        await this.audit.record(
          {
            actorId: principal.id,
            action: 'client.created',
            entityType: 'client',
            entityId: row!.id,
            after: { code: row!.code, name: row!.name },
            ip,
          },
          tx,
        );
        return toClientDto(row!, []);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'clients_code_idx'))
        throw Problem.conflict('client_code_exists', 'Ya existe un cliente con ese código');
      throw error;
    }
  }

  async update(
    principal: Principal,
    id: string,
    body: Schema<'UpdateClientRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ) {
    const row = await this.find(id);
    if (!row || !this.canSee(principal, id)) throw Problem.notFound('El cliente no existe');
    assertAllowed(principal, 'clients:manage', { clientId: id });
    checkIfMatch(row, ifMatch);
    if (body.timezone) validateTimezone(body.timezone);
    const changes: Partial<ClientRow> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.country !== undefined) changes.country = body.country?.toUpperCase() ?? null;
    if (body.timezone !== undefined) changes.timezone = body.timezone;
    if (body.businessHours !== undefined) changes.businessHours = validateHours(body.businessHours);
    if (body.status !== undefined) changes.status = body.status;

    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(clients)
        .set({ ...changes, updatedAt: new Date(), version: sql`${clients.version} + 1` })
        .where(and(eq(clients.id, id), eq(clients.version, row.version)))
        .returning();
      if (!updated) throw Problem.preconditionFailed();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'client.updated',
          entityType: 'client',
          entityId: id,
          before: pick(row, Object.keys(changes)),
          after: changes,
          ip,
        },
        tx,
      );
      const managers = await this.managersOf([id]);
      return { client: toClientDto(updated, managers.get(id) ?? []), etag: etagOf(updated) };
    });
  }

  async setManagers(
    principal: Principal,
    id: string,
    userIds: string[],
    ip: string,
  ): Promise<ClientDto> {
    const row = await this.find(id);
    if (!row) throw Problem.notFound('El cliente no existe');
    assertMinScope(principal, 'clients:manage', 'global');
    const unique = [...new Set(userIds)];
    if (unique.length) {
      const valid = await this.db
        .select({ id: users.id })
        .from(users)
        .innerJoin(
          userRoles,
          and(
            eq(userRoles.userId, users.id),
            eq(userRoles.role, 'delivery_manager' satisfies RoleKey),
          ),
        )
        .where(and(inArray(users.id, unique), inArray(users.status, ['active', 'invited'])));
      const validIds = new Set(valid.map((v) => v.id));
      const invalid = unique.filter((u) => !validIds.has(u));
      if (invalid.length) {
        throw Problem.badRequest(
          'Cada Delivery Manager debe ser un usuario habilitado con el rol delivery_manager',
          invalid.map((u) => ({ path: 'body.userIds', message: `${u} no es Delivery Manager` })),
        );
      }
    }
    const before = (await this.managersOf([id])).get(id) ?? [];
    await this.db.transaction(async (tx) => {
      await tx.delete(clientManagers).where(eq(clientManagers.clientId, id));
      if (unique.length)
        await tx.insert(clientManagers).values(unique.map((userId) => ({ clientId: id, userId })));
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'client.managers_changed',
          entityType: 'client',
          entityId: id,
          before: { managerIds: before },
          after: { managerIds: unique },
          ip,
        },
        tx,
      );
    });
    return toClientDto(row, unique);
  }

  async holidays(principal: Principal, id: string) {
    const row = await this.find(id);
    if (!row || !this.canSee(principal, id)) throw Problem.notFound('El cliente no existe');
    return { data: await this.holidayRows(id) };
  }

  async setHolidays(principal: Principal, id: string, holidays: Schema<'Holiday'>[], ip: string) {
    const row = await this.find(id);
    if (!row || !this.canSee(principal, id)) throw Problem.notFound('El cliente no existe');
    assertAllowed(principal, 'clients:manage', { clientId: id });
    const byDate = new Map(holidays.map((h) => [h.date, h.name.trim()]));
    if (byDate.size !== holidays.length)
      throw Problem.badRequest('Hay fechas repetidas', [
        { path: 'body.holidays', message: 'Fechas repetidas' },
      ]);
    await this.db.transaction(async (tx) => {
      await tx.delete(clientHolidays).where(eq(clientHolidays.clientId, id));
      if (byDate.size)
        await tx
          .insert(clientHolidays)
          .values([...byDate].map(([date, name]) => ({ clientId: id, date, name })));
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'client.holidays_changed',
          entityType: 'client',
          entityId: id,
          after: { count: byDate.size },
          ip,
        },
        tx,
      );
    });
    return { data: await this.holidayRows(id) };
  }

  /** Calendario laboral del cliente para calcular el SLA. */
  async calendar(clientId: string): Promise<Calendar> {
    const row = await this.find(clientId);
    if (!row) throw Problem.notFound('El cliente no existe');
    const holidays = await this.holidayRows(clientId);
    return {
      timezone: row.timezone,
      ...row.businessHours,
      holidays: new Set(holidays.map((h) => h.date)),
    };
  }

  find(id: string) {
    return this.db
      .select()
      .from(clients)
      .where(eq(clients.id, id))
      .then((rows) => rows[0]);
  }

  private holidayRows(clientId: string) {
    return this.db
      .select({ date: clientHolidays.date, name: clientHolidays.name })
      .from(clientHolidays)
      .where(eq(clientHolidays.clientId, clientId))
      .orderBy(asc(clientHolidays.date));
  }

  private async managersOf(ids: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!ids.length) return map;
    const rows = await this.db
      .select()
      .from(clientManagers)
      .where(inArray(clientManagers.clientId, ids));
    for (const row of rows) map.set(row.clientId, [...(map.get(row.clientId) ?? []), row.userId]);
    return map;
  }
}

export function toClientDto(row: ClientRow, managerIds: string[]): ClientDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    country: row.country,
    timezone: row.timezone,
    businessHours: row.businessHours,
    status: row.status,
    managerIds,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function validateTimezone(zone: string) {
  if (!isValidTimezone(zone)) {
    throw Problem.badRequest('Zona horaria inválida', [
      { path: 'body.timezone', message: 'Usa una zona IANA, por ejemplo America/Santiago' },
    ]);
  }
}

function validateHours(hours: BusinessHours): BusinessHours {
  if (hours.end <= hours.start) {
    throw Problem.badRequest('Horario inválido', [
      { path: 'body.businessHours.end', message: 'Debe ser posterior al inicio' },
    ]);
  }
  return { days: [...new Set(hours.days)].sort(), start: hours.start, end: hours.end };
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function pick<T extends object>(row: T, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, row[key as keyof T]]));
}
