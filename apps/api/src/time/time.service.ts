import { can } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import { type Database, newId, timeEntries, type TimeEntryRow } from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { allows, scopeCondition } from '../auth/scope.js';
import { OutboxService } from '../common/outbox.service.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { DB } from '../database/database.module.js';
import { INTERNAL_MEMBER_ROLES, ProjectsService } from '../projects/projects.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { WorkService } from '../work/work.service.js';

type TimeEntryDto = Schema<'TimeEntry'>;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const DAY_LIMIT = 24 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TimeListQuery {
  limit: number;
  cursor?: string;
  userId?: string;
  projectId?: string;
  ticketId?: string;
  status?: Schema<'TimeEntryStatus'>;
  from?: string;
  to?: string;
}

@Injectable()
export class TimeService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(WorkService) private readonly work: WorkService,
  ) {}

  async list(principal: Principal, query: TimeListQuery) {
    const filters: SQL[] = [];
    const who = query.userId ?? 'me';
    if (who === 'me' || who === principal.id) {
      filters.push(eq(timeEntries.userId, principal.id));
    } else {
      if (!can(principal.roles, 'time:read-team')) {
        throw Problem.forbidden(
          'missing_permission',
          'Necesitas el permiso time:read-team para ver horas de otras personas',
        );
      }
      if (who !== 'all') {
        if (!UUID.test(who))
          throw Problem.badRequest('Filtro inválido', [
            { path: 'query.userId', message: 'Usa un ID, "me" o "all"' },
          ]);
        filters.push(eq(timeEntries.userId, who));
      }
      const scope = scopeCondition(principal, 'time:read-team', {
        clientId: timeEntries.clientId,
        projectId: timeEntries.projectId,
      });
      if (scope) filters.push(or(scope, eq(timeEntries.userId, principal.id))!);
    }
    if (query.projectId) filters.push(eq(timeEntries.projectId, query.projectId));
    if (query.ticketId) filters.push(eq(timeEntries.ticketId, query.ticketId));
    if (query.status) filters.push(eq(timeEntries.status, query.status));
    if (query.from) filters.push(gte(timeEntries.date, query.from));
    if (query.to) filters.push(lte(timeEntries.date, query.to));

    const [total] = await this.db
      .select({ minutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
      .from(timeEntries)
      .where(and(...filters));

    const after = decodeCursor(query.cursor);
    if (after) filters.push(lt(timeEntries.id, after));
    const rows = await this.db
      .select()
      .from(timeEntries)
      .where(and(...filters))
      .orderBy(desc(timeEntries.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      data: page.map(toTimeEntryDto),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
      totalMinutes: total!.minutes,
    };
  }

  async create(
    principal: Principal,
    body: Schema<'CreateTimeEntryRequest'>,
    ip: string,
  ): Promise<TimeEntryDto> {
    const project = await this.projects.visible(principal, body.projectId);
    const role = await this.projects.memberRole(project.id, principal.id);
    if (!role || !INTERNAL_MEMBER_ROLES.includes(role)) {
      throw Problem.forbidden(
        'not_project_member',
        'Solo puedes registrar horas en proyectos donde eres miembro del equipo',
      );
    }
    if (body.ticketId && body.taskId) {
      throw Problem.badRequest('Elige un ticket o una tarea, no ambos', [
        { path: 'body.taskId', message: 'Solo uno' },
      ]);
    }
    let ticketId: string | null = null;
    if (body.ticketId) {
      const ticket = await this.tickets.find(body.ticketId);
      if (!ticket || ticket.projectId !== project.id) {
        throw Problem.badRequest('Ticket inválido', [
          { path: 'body.ticketId', message: 'El ticket no pertenece al proyecto' },
        ]);
      }
      ticketId = ticket.id;
    }
    if (body.taskId) {
      const task = await this.work.findTask(body.taskId);
      if (!task || task.projectId !== project.id) {
        throw Problem.badRequest('Tarea inválida', [
          { path: 'body.taskId', message: 'La tarea no pertenece al proyecto' },
        ]);
      }
    }
    checkDate(body.date);

    return this.db.transaction(async (tx) => {
      await this.checkDailyLimit(tx, principal.id, body.date, body.minutes);
      const [row] = await tx
        .insert(timeEntries)
        .values({
          id: newId(),
          userId: principal.id,
          projectId: project.id,
          clientId: project.clientId,
          ticketId,
          taskId: body.taskId ?? null,
          date: body.date,
          minutes: body.minutes,
          description: body.description.trim(),
          billable: body.billable ?? true,
        })
        .returning();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'time.logged',
          entityType: 'time_entry',
          entityId: row!.id,
          after: { projectId: project.id, date: body.date, minutes: body.minutes },
          ip,
        },
        tx,
      );
      return toTimeEntryDto(row!);
    });
  }

  async update(
    principal: Principal,
    id: string,
    body: Schema<'UpdateTimeEntryRequest'>,
    ip: string,
  ) {
    const entry = await this.ownEditable(principal, id);
    if (body.date) checkDate(body.date);
    return this.db.transaction(async (tx) => {
      if (body.date !== undefined || body.minutes !== undefined) {
        await this.checkDailyLimit(
          tx,
          principal.id,
          body.date ?? entry.date,
          body.minutes ?? entry.minutes,
          entry.id,
        );
      }
      const [row] = await tx
        .update(timeEntries)
        .set({
          ...body,
          status: 'draft',
          rejectionReason: null,
          approverId: null,
          decidedAt: null,
          updatedAt: new Date(),
          version: sql`${timeEntries.version} + 1`,
        })
        .where(eq(timeEntries.id, id))
        .returning();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'time.updated',
          entityType: 'time_entry',
          entityId: id,
          before: { date: entry.date, minutes: entry.minutes, status: entry.status },
          after: { ...body, status: 'draft' },
          ip,
        },
        tx,
      );
      return toTimeEntryDto(row!);
    });
  }

  async remove(principal: Principal, id: string, ip: string) {
    const entry = await this.ownEditable(principal, id);
    await this.db.transaction(async (tx) => {
      await tx.delete(timeEntries).where(eq(timeEntries.id, id));
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'time.deleted',
          entityType: 'time_entry',
          entityId: id,
          before: { date: entry.date, minutes: entry.minutes },
          ip,
        },
        tx,
      );
    });
  }

  async submit(principal: Principal, body: Schema<'SubmitTimeEntriesRequest'>, ip: string) {
    const filters: SQL[] = [
      eq(timeEntries.userId, principal.id),
      inArray(timeEntries.status, ['draft', 'rejected']),
    ];
    if (body.ids) filters.push(inArray(timeEntries.id, body.ids));
    if (body.from) filters.push(gte(timeEntries.date, body.from));
    if (body.to) filters.push(lte(timeEntries.date, body.to));
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(timeEntries)
        .set({
          status: 'submitted',
          rejectionReason: null,
          updatedAt: new Date(),
          version: sql`${timeEntries.version} + 1`,
        })
        .where(and(...filters))
        .returning();
      if (rows.length) {
        await this.audit.record(
          {
            actorId: principal.id,
            action: 'time.submitted',
            entityType: 'user',
            entityId: principal.id,
            after: { count: rows.length, ids: rows.map((r) => r.id) },
            ip,
          },
          tx,
        );
        await this.outbox.emit(tx, 'time.submitted', {
          actorId: principal.id,
          projectIds: [...new Set(rows.map((r) => r.projectId))],
          minutes: rows.reduce((sum, r) => sum + r.minutes, 0),
          count: rows.length,
        });
      }
      return { data: rows.map(toTimeEntryDto) };
    });
  }

  async decide(principal: Principal, body: Schema<'DecideTimeEntriesRequest'>, ip: string) {
    if (body.decision === 'reject' && !body.reason) {
      throw Problem.badRequest('Rechazar exige un motivo', [
        { path: 'body.reason', message: 'Campo obligatorio al rechazar' },
      ]);
    }
    const rows = await this.db.select().from(timeEntries).where(inArray(timeEntries.id, body.ids));
    if (rows.length !== body.ids.length)
      throw Problem.notFound('Algún registro de horas no existe');
    for (const row of rows) {
      if (
        !allows(principal, 'time:approve', { projectId: row.projectId, clientId: row.clientId })
      ) {
        throw Problem.forbidden('missing_permission', 'No puedes aprobar horas de este proyecto');
      }
      if (row.userId === principal.id)
        throw Problem.forbidden('cannot_approve_own_time', 'No puedes aprobar tus propias horas');
      if (row.status !== 'submitted')
        throw Problem.conflict('not_submitted', 'Solo se deciden horas enviadas a aprobación');
    }
    const approved = body.decision === 'approve';
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(timeEntries)
        .set({
          status: approved ? 'approved' : 'rejected',
          approverId: principal.id,
          decidedAt: new Date(),
          rejectionReason: approved ? null : body.reason!,
          updatedAt: new Date(),
          version: sql`${timeEntries.version} + 1`,
        })
        .where(
          and(
            inArray(timeEntries.id, body.ids),
            eq(timeEntries.status, 'submitted'),
            ne(timeEntries.userId, principal.id),
          ),
        )
        .returning();
      if (updated.length !== body.ids.length)
        throw Problem.conflict('concurrent_change', 'Algún registro cambió mientras se decidía');
      await this.audit.record(
        {
          actorId: principal.id,
          action: approved ? 'time.approved' : 'time.rejected',
          entityType: 'user',
          entityId: principal.id,
          after: { ids: body.ids, ...(approved ? {} : { reason: body.reason }) },
          ip,
        },
        tx,
      );
      for (const userId of new Set(updated.map((r) => r.userId))) {
        await this.outbox.emit(tx, approved ? 'time.approved' : 'time.rejected', {
          actorId: principal.id,
          userId,
          count: updated.filter((r) => r.userId === userId).length,
          reason: body.reason ?? null,
        });
      }
      return { data: updated.map(toTimeEntryDto) };
    });
  }

  private async ownEditable(principal: Principal, id: string): Promise<TimeEntryRow> {
    const [entry] = await this.db.select().from(timeEntries).where(eq(timeEntries.id, id));
    if (!entry || entry.userId !== principal.id)
      throw Problem.notFound('El registro de horas no existe');
    if (entry.status !== 'draft' && entry.status !== 'rejected') {
      throw Problem.conflict(
        'time_entry_locked',
        'Solo se corrigen horas en borrador o rechazadas',
      );
    }
    return entry;
  }

  private async checkDailyLimit(
    tx: Tx,
    userId: string,
    date: string,
    minutes: number,
    excludeId?: string,
  ) {
    const [row] = await tx
      .select({ total: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.userId, userId),
          eq(timeEntries.date, date),
          excludeId ? ne(timeEntries.id, excludeId) : undefined,
        ),
      );
    if (row!.total + minutes > DAY_LIMIT) {
      throw Problem.conflict(
        'daily_limit_exceeded',
        `Ese día ya tiene ${Math.round(row!.total / 6) / 10} h; el máximo es 24 h`,
      );
    }
  }
}

function checkDate(date: string) {
  const tomorrow = new Date(Date.now() + 36 * 3600_000).toISOString().slice(0, 10);
  if (date > tomorrow) {
    throw Problem.badRequest('Fecha inválida', [
      { path: 'body.date', message: 'No se registran horas a futuro' },
    ]);
  }
}

export function toTimeEntryDto(row: TimeEntryRow): TimeEntryDto {
  return {
    id: row.id,
    userId: row.userId,
    projectId: row.projectId,
    ticketId: row.ticketId,
    taskId: row.taskId,
    date: row.date,
    minutes: row.minutes,
    description: row.description,
    billable: row.billable,
    status: row.status,
    approverId: row.approverId,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
