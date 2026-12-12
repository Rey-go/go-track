import { can } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import {
  auditLog,
  type Database,
  newId,
  slaClocks,
  type SlaClockRow,
  ticketComments,
  tickets,
  type TicketRow,
  ticketWatchers,
  users,
} from '@go-track/db';
import {
  type Calendar,
  type ClockState,
  clockProgress,
  clockStatus,
  completeClock,
  consumedMinutes,
  pauseClock,
  resumeClock,
  retargetClock,
  startClock,
} from '@go-track/sla';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { allows, scopeCondition } from '../auth/scope.js';
import { ClientsService, escapeLike } from '../clients/clients.service.js';
import { ContractsService } from '../clients/contracts.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { OutboxService } from '../common/outbox.service.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { checkIfMatch, etagOf } from '../common/versioning.js';
import { DB } from '../database/database.module.js';
import { INTERNAL_MEMBER_ROLES, ProjectsService } from '../projects/projects.service.js';

type TicketDto = Schema<'Ticket'>;
type TicketStatus = Schema<'TicketStatus'>;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Metric = 'first_response' | 'resolution';

/** Flujo de estados permitido. `assigned` se alcanza asignando el ticket. */
export const TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  new: ['in_progress', 'waiting_customer', 'resolved', 'closed'],
  assigned: ['in_progress', 'waiting_customer', 'resolved', 'closed'],
  in_progress: ['waiting_customer', 'resolved', 'closed'],
  waiting_customer: ['in_progress', 'resolved', 'closed'],
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
};

/** Lo único que un cliente externo puede hacer: aceptar (cerrar) o reabrir un ticket resuelto. */
const EXTERNAL_TRANSITIONS: Partial<Record<TicketStatus, TicketStatus[]>> = {
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
};

const OPEN_STATUSES: TicketStatus[] = ['new', 'assigned', 'in_progress', 'waiting_customer'];
const CODE = /^GT-(\d{1,9})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TicketListQuery {
  limit: number;
  cursor?: string;
  projectId?: string;
  clientId?: string;
  status?: TicketStatus[];
  priority?: Schema<'Priority'>;
  assigneeId?: string;
  requesterId?: string;
  slaAtRisk?: boolean;
  q?: string;
}

@Injectable()
export class TicketsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Consulta
  // ---------------------------------------------------------------------------

  async list(principal: Principal, query: TicketListQuery) {
    const filters: SQL[] = [];
    const scope = scopeCondition(principal, 'tickets:read', {
      clientId: tickets.clientId,
      projectId: tickets.projectId,
      owners: [tickets.requesterId, tickets.assigneeId],
    });
    if (scope) filters.push(scope);
    if (query.projectId) filters.push(eq(tickets.projectId, query.projectId));
    if (query.clientId) filters.push(eq(tickets.clientId, query.clientId));
    if (query.status?.length) filters.push(inArray(tickets.status, query.status));
    if (query.priority) filters.push(eq(tickets.priority, query.priority));
    if (query.assigneeId === 'none') filters.push(isNull(tickets.assigneeId));
    else if (query.assigneeId)
      filters.push(
        eq(tickets.assigneeId, this.userFilter(principal, query.assigneeId, 'assigneeId')),
      );
    if (query.requesterId)
      filters.push(
        eq(tickets.requesterId, this.userFilter(principal, query.requesterId, 'requesterId')),
      );
    if (query.q) {
      const code = CODE.exec(query.q.trim());
      filters.push(
        code
          ? eq(tickets.number, Number(code[1]))
          : ilike(tickets.title, `%${escapeLike(query.q)}%`),
      );
    }
    if (query.slaAtRisk) {
      // En riesgo: reloj abierto que ya alcanzó el 75 % (lo marca el worker) o cuyo vencimiento pasó.
      filters.push(
        exists(
          this.db
            .select({ one: sql`1` })
            .from(slaClocks)
            .where(
              and(
                eq(slaClocks.ticketId, tickets.id),
                isNull(slaClocks.completedAt),
                or(gte(slaClocks.alertLevel, 75), lt(slaClocks.dueAt, new Date())),
              ),
            ),
        ),
      );
    }
    const after = decodeCursor(query.cursor);
    if (after) filters.push(lt(tickets.id, after));

    const rows = await this.db
      .select()
      .from(tickets)
      .where(and(...filters))
      .orderBy(desc(tickets.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      data: await this.toDtos(page),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }

  async get(principal: Principal, idOrCode: string) {
    const row = await this.visible(principal, idOrCode);
    return { ticket: (await this.toDtos([row]))[0]!, etag: etagOf(row) };
  }

  // ---------------------------------------------------------------------------
  // Crear
  // ---------------------------------------------------------------------------

  async create(
    principal: Principal,
    body: Schema<'CreateTicketRequest'>,
    idempotencyKey: string | undefined,
    ip: string,
  ): Promise<{ status: number; body: TicketDto }> {
    const requestHash = IdempotencyService.hash(body);
    const previous = await this.idempotency.lookup<TicketDto>(
      principal.id,
      idempotencyKey,
      requestHash,
    );
    if (previous) return previous;

    const project = await this.projects.find(body.projectId);
    const resource = { projectId: body.projectId, clientId: project?.clientId };
    if (!project || !allows(principal, 'projects:read', resource))
      throw Problem.notFound('El proyecto no existe');
    if (!allows(principal, 'tickets:create', resource)) {
      throw Problem.forbidden('missing_permission', 'No puedes crear tickets en este proyecto');
    }
    if (project.status === 'closed')
      throw Problem.conflict('project_closed', 'El proyecto está cerrado');

    let requesterId = principal.id;
    if (body.requesterId && body.requesterId !== principal.id) {
      if (!allows(principal, 'tickets:assign', resource)) {
        throw Problem.forbidden(
          'missing_permission',
          'Solo quien asigna tickets puede indicar otro solicitante',
        );
      }
      const [requester] = await this.db.select().from(users).where(eq(users.id, body.requesterId));
      if (!requester || requester.status === 'deactivated' || requester.status === 'suspended') {
        throw Problem.badRequest('Solicitante inválido', [
          { path: 'body.requesterId', message: 'Usuario inexistente o sin acceso' },
        ]);
      }
      requesterId = body.requesterId;
    }

    const now = new Date();
    const calendar = await this.clients.calendar(project.clientId);
    const policy = await this.contracts.policyFor(project.contractId, body.priority);

    return this.db.transaction(async (tx) => {
      const id = newId();
      const [row] = await tx
        .insert(tickets)
        .values({
          id,
          projectId: project.id,
          clientId: project.clientId,
          contractId: project.contractId,
          type: body.type,
          priority: body.priority,
          title: body.title.trim(),
          description: body.description,
          module: body.module ?? null,
          requesterId,
        })
        .returning();

      if (policy) {
        const bho = policy.businessHoursOnly;
        await this.saveClock(
          tx,
          id,
          'first_response',
          startClock(now, policy.firstResponseMinutes, bho, calendar),
        );
        await this.saveClock(
          tx,
          id,
          'resolution',
          startClock(now, policy.resolutionMinutes, bho, calendar),
        );
      }
      const watchers = [...new Set([requesterId, principal.id])];
      await tx.insert(ticketWatchers).values(watchers.map((userId) => ({ ticketId: id, userId })));

      await this.audit.record(
        {
          actorId: principal.id,
          action: 'ticket.created',
          entityType: 'ticket',
          entityId: id,
          after: { code: code(row!), priority: row!.priority, type: row!.type, title: row!.title },
          ip,
        },
        tx,
      );
      await this.outbox.emit(tx, 'ticket.created', eventPayload(row!, principal.id));

      const dto = (await this.toDtos([row!], tx))[0]!;
      await this.idempotency.store(tx, principal.id, idempotencyKey, requestHash, 201, dto);
      return { status: 201, body: dto };
    });
  }

  // ---------------------------------------------------------------------------
  // Actualizar, asignar y cambiar estado
  // ---------------------------------------------------------------------------

  async update(
    principal: Principal,
    idOrCode: string,
    body: Schema<'UpdateTicketRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ) {
    const row = await this.visible(principal, idOrCode);
    const resource = resourceOf(row);
    if (!this.isInternal(principal) || !allows(principal, 'tickets:work', resource)) {
      throw Problem.forbidden('missing_permission', 'No puedes editar este ticket');
    }
    if (
      body.priority &&
      body.priority !== row.priority &&
      !allows(principal, 'tickets:assign', resource)
    ) {
      throw Problem.forbidden('missing_permission', 'Cambiar la prioridad requiere tickets:assign');
    }
    checkIfMatch(row, ifMatch);

    const changes: Partial<TicketRow> = {};
    if (body.title !== undefined) changes.title = body.title.trim();
    if (body.description !== undefined) changes.description = body.description;
    if (body.type !== undefined) changes.type = body.type;
    if (body.module !== undefined) changes.module = body.module;
    if (body.priority !== undefined && body.priority !== row.priority)
      changes.priority = body.priority;

    return this.db.transaction(async (tx) => {
      if (changes.priority) await this.retarget(tx, row, changes.priority);
      const updated = await this.bump(tx, row, changes);
      await this.audit.record(
        {
          actorId: principal.id,
          action: changes.priority ? 'ticket.priority_changed' : 'ticket.updated',
          entityType: 'ticket',
          entityId: row.id,
          before: Object.fromEntries(
            Object.keys(changes).map((k) => [k, row[k as keyof TicketRow]]),
          ),
          after: changes,
          ip,
        },
        tx,
      );
      if (changes.priority) {
        await this.outbox.emit(tx, 'ticket.priority_changed', {
          ...eventPayload(updated, principal.id),
          previousPriority: row.priority,
        });
      }
      return { ticket: (await this.toDtos([updated], tx))[0]!, etag: etagOf(updated) };
    });
  }

  async assign(principal: Principal, idOrCode: string, assigneeId: string | null, ip: string) {
    const row = await this.visible(principal, idOrCode);
    if (!allows(principal, 'tickets:assign', resourceOf(row))) {
      throw Problem.forbidden('missing_permission', 'No puedes asignar este ticket');
    }
    if (row.status === 'closed') throw Problem.conflict('ticket_closed', 'El ticket está cerrado');
    if (assigneeId) {
      const role = await this.projects.memberRole(row.projectId, assigneeId);
      if (!role || !INTERNAL_MEMBER_ROLES.includes(role)) {
        throw Problem.badRequest('Responsable inválido', [
          {
            path: 'body.assigneeId',
            message: 'Debe ser miembro interno del proyecto (PM, consultor o soporte)',
          },
        ]);
      }
      const [user] = await this.db
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, assigneeId));
      if (user?.status !== 'active' && user?.status !== 'invited') {
        throw Problem.badRequest('Responsable inválido', [
          { path: 'body.assigneeId', message: 'El usuario no tiene acceso' },
        ]);
      }
    }
    if (assigneeId === row.assigneeId) return (await this.toDtos([row]))[0]!;

    const changes: Partial<TicketRow> = { assigneeId };
    if (assigneeId && row.status === 'new') changes.status = 'assigned';
    if (!assigneeId && row.status === 'assigned') changes.status = 'new';

    return this.db.transaction(async (tx) => {
      const updated = await this.bump(tx, row, changes);
      if (assigneeId)
        await tx
          .insert(ticketWatchers)
          .values({ ticketId: row.id, userId: assigneeId })
          .onConflictDoNothing();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'ticket.assigned',
          entityType: 'ticket',
          entityId: row.id,
          before: { assigneeId: row.assigneeId, status: row.status },
          after: { assigneeId, status: updated.status },
          ip,
        },
        tx,
      );
      await this.outbox.emit(tx, 'ticket.assigned', {
        ...eventPayload(updated, principal.id),
        previousAssigneeId: row.assigneeId,
      });
      return (await this.toDtos([updated], tx))[0]!;
    });
  }

  async transition(
    principal: Principal,
    idOrCode: string,
    to: TicketStatus,
    comment: string | undefined,
    ip: string,
  ) {
    const row = await this.visible(principal, idOrCode);
    if (!allows(principal, 'tickets:work', resourceOf(row))) {
      throw Problem.forbidden('missing_permission', 'No puedes atender este ticket');
    }
    const internal = this.isInternal(principal);
    const allowed = (internal ? TRANSITIONS : EXTERNAL_TRANSITIONS)[row.status] ?? [];
    if (to === row.status) return (await this.toDtos([row]))[0]!;
    if (!allowed.includes(to)) {
      throw Problem.conflict(
        'invalid_transition',
        `No se puede pasar de "${row.status}" a "${to}"${internal ? '' : ' (un cliente solo puede cerrar o reabrir un ticket resuelto)'}`,
      );
    }

    const now = new Date();
    const calendar = await this.clients.calendar(row.clientId);
    return this.db.transaction(async (tx) => {
      const clocks = await this.loadClocks(tx, [row.id]);
      const first = clocks.get(row.id)?.get('first_response');
      const resolution = clocks.get(row.id)?.get('resolution');
      const changes: Partial<TicketRow> = { status: to };
      const reopening =
        (row.status === 'resolved' || row.status === 'closed') && OPEN_STATUSES.includes(to);

      // Primera respuesta: la cumple cualquier avance hecho por Go.
      if (internal && first && !first.completedAt && to !== 'closed') {
        await this.saveClock(tx, row.id, 'first_response', completeClock(first, now, calendar));
        changes.firstRespondedAt = now;
      }
      if (resolution) {
        let next = resolution;
        if (to === 'waiting_customer') next = pauseClock(resolution, now, calendar);
        else if (to === 'resolved' || to === 'closed')
          next = completeClock(resolution, now, calendar);
        else if (reopening || row.status === 'waiting_customer')
          next = resumeClock(resolution, now, calendar);
        if (next !== resolution) await this.saveClock(tx, row.id, 'resolution', next);
      }
      if (to === 'resolved') changes.resolvedAt = now;
      if (to === 'closed') changes.closedAt = now;
      if (reopening) {
        changes.resolvedAt = null;
        changes.closedAt = null;
      }

      const updated = await this.bump(tx, row, changes);
      if (comment) await this.insertComment(tx, row.id, principal.id, comment, 'public');
      await this.audit.record(
        {
          actorId: principal.id,
          action: reopening ? 'ticket.reopened' : 'ticket.status_changed',
          entityType: 'ticket',
          entityId: row.id,
          before: { status: row.status },
          after: { status: to },
          ip,
        },
        tx,
      );
      await this.outbox.emit(tx, 'ticket.status_changed', {
        ...eventPayload(updated, principal.id),
        previousStatus: row.status,
      });
      return (await this.toDtos([updated], tx))[0]!;
    });
  }

  // ---------------------------------------------------------------------------
  // Comentarios e historial
  // ---------------------------------------------------------------------------

  async comments(principal: Principal, idOrCode: string) {
    const row = await this.visible(principal, idOrCode);
    const internalAllowed = allows(principal, 'tickets:read-internal', resourceOf(row));
    const rows = await this.db
      .select()
      .from(ticketComments)
      .where(
        and(
          eq(ticketComments.ticketId, row.id),
          internalAllowed ? undefined : eq(ticketComments.visibility, 'public'),
        ),
      )
      .orderBy(asc(ticketComments.id));
    return { data: rows.map(toCommentDto) };
  }

  async addComment(
    principal: Principal,
    idOrCode: string,
    body: Schema<'CreateCommentRequest'>,
    ip: string,
  ) {
    const row = await this.visible(principal, idOrCode);
    const resource = resourceOf(row);
    if (!allows(principal, 'tickets:work', resource)) {
      throw Problem.forbidden('missing_permission', 'No puedes comentar este ticket');
    }
    const visibility = body.visibility ?? 'public';
    if (visibility === 'internal' && !allows(principal, 'tickets:read-internal', resource)) {
      throw Problem.forbidden('missing_permission', 'No puedes escribir comentarios internos');
    }
    if (row.status === 'closed')
      throw Problem.conflict('ticket_closed', 'El ticket está cerrado; reábrelo para comentar');

    const internal = this.isInternal(principal);
    const now = new Date();
    const calendar = await this.clients.calendar(row.clientId);

    return this.db.transaction(async (tx) => {
      const comment = await this.insertComment(tx, row.id, principal.id, body.body, visibility);
      const changes: Partial<TicketRow> = {};
      const clocks = (await this.loadClocks(tx, [row.id])).get(row.id);

      // La primera respuesta pública de Go a otra persona cumple el SLA de primera respuesta.
      if (
        internal &&
        visibility === 'public' &&
        principal.id !== row.requesterId &&
        !row.firstRespondedAt
      ) {
        changes.firstRespondedAt = now;
        const first = clocks?.get('first_response');
        if (first && !first.completedAt)
          await this.saveClock(tx, row.id, 'first_response', completeClock(first, now, calendar));
      }
      // Si el solicitante responde a un ticket en espera, vuelve a "en progreso" y el SLA se reanuda.
      if (principal.id === row.requesterId && row.status === 'waiting_customer') {
        changes.status = 'in_progress';
        const resolution = clocks?.get('resolution');
        if (resolution)
          await this.saveClock(tx, row.id, 'resolution', resumeClock(resolution, now, calendar));
      }
      await this.bump(tx, row, changes);
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'ticket.commented',
          entityType: 'ticket',
          entityId: row.id,
          after: {
            commentId: comment.id,
            visibility,
            ...(changes.status ? { status: changes.status } : {}),
          },
          ip,
        },
        tx,
      );
      await this.outbox.emit(tx, 'ticket.commented', {
        ...eventPayload(row, principal.id),
        commentId: comment.id,
        visibility,
        mentions: extractMentions(body.body),
      });
      return toCommentDto(comment);
    });
  }

  async history(principal: Principal, idOrCode: string) {
    const row = await this.visible(principal, idOrCode);
    if (!allows(principal, 'tickets:read-internal', resourceOf(row))) {
      throw Problem.forbidden('missing_permission', 'No puedes ver el historial de este ticket');
    }
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'ticket'), eq(auditLog.entityId, row.id)))
      .orderBy(desc(auditLog.id))
      .limit(200);
    return {
      data: rows.map((r) => ({
        id: r.id,
        actorId: r.actorId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
        ip: null,
        occurredAt: r.occurredAt.toISOString(),
      })),
      nextCursor: null,
    };
  }

  // ---------------------------------------------------------------------------
  // Auxiliares
  // ---------------------------------------------------------------------------

  /** Busca un ticket por ID o código y exige poder verlo (404 si no). */
  async visible(principal: Principal, idOrCode: string): Promise<TicketRow> {
    const row = await this.find(idOrCode);
    if (!row || !this.canRead(principal, row)) throw Problem.notFound('El ticket no existe');
    return row;
  }

  async find(idOrCode: string): Promise<TicketRow | undefined> {
    const match = CODE.exec(idOrCode);
    if (!match && !UUID.test(idOrCode)) return undefined;
    const condition = match ? eq(tickets.number, Number(match[1])) : eq(tickets.id, idOrCode);
    const [row] = await this.db.select().from(tickets).where(condition);
    return row;
  }

  private canRead(principal: Principal, row: TicketRow): boolean {
    const base = { projectId: row.projectId, clientId: row.clientId };
    return (
      allows(principal, 'tickets:read', { ...base, ownerId: row.requesterId }) ||
      allows(principal, 'tickets:read', { ...base, ownerId: row.assigneeId })
    );
  }

  /** Miembro del equipo de Go (no cliente externo). */
  private isInternal(principal: Principal): boolean {
    return can(principal.roles, 'tickets:read-internal');
  }

  private userFilter(principal: Principal, value: string, field: string): string {
    if (value === 'me') return principal.id;
    if (!UUID.test(value)) {
      throw Problem.badRequest('Filtro inválido', [
        { path: `query.${field}`, message: 'Usa un ID de usuario, "me" o "none"' },
      ]);
    }
    return value;
  }

  private async bump(tx: Tx, row: TicketRow, changes: Partial<TicketRow>): Promise<TicketRow> {
    const [updated] = await tx
      .update(tickets)
      .set({ ...changes, updatedAt: new Date(), version: sql`${tickets.version} + 1` })
      .where(and(eq(tickets.id, row.id), eq(tickets.version, row.version)))
      .returning();
    if (!updated) throw Problem.preconditionFailed();
    return updated;
  }

  private async insertComment(
    tx: Tx,
    ticketId: string,
    authorId: string,
    body: string,
    visibility: 'public' | 'internal',
  ) {
    const [comment] = await tx
      .insert(ticketComments)
      .values({ id: newId(), ticketId, authorId, body, visibility })
      .returning();
    return comment!;
  }

  private async retarget(tx: Tx, row: TicketRow, priority: Schema<'Priority'>) {
    const policy = await this.contracts.policyFor(row.contractId, priority);
    if (!policy) return;
    const now = new Date();
    const calendar = await this.clients.calendar(row.clientId);
    const clocks = (await this.loadClocks(tx, [row.id])).get(row.id);
    const first = clocks?.get('first_response');
    const resolution = clocks?.get('resolution');
    const bho = policy.businessHoursOnly;
    await this.saveClock(
      tx,
      row.id,
      'first_response',
      first
        ? retargetClock(first, policy.firstResponseMinutes, bho, now, calendar)
        : startClock(new Date(row.createdAt), policy.firstResponseMinutes, bho, calendar),
    );
    await this.saveClock(
      tx,
      row.id,
      'resolution',
      resolution
        ? retargetClock(resolution, policy.resolutionMinutes, bho, now, calendar)
        : startClock(new Date(row.createdAt), policy.resolutionMinutes, bho, calendar),
    );
  }

  private async loadClocks(executor: Database | Tx, ticketIds: string[]) {
    const map = new Map<string, Map<Metric, ClockState>>();
    if (!ticketIds.length) return map;
    const rows = await executor
      .select()
      .from(slaClocks)
      .where(inArray(slaClocks.ticketId, ticketIds));
    for (const row of rows) {
      const byMetric = map.get(row.ticketId) ?? new Map<Metric, ClockState>();
      byMetric.set(row.metric, clockFromRow(row));
      map.set(row.ticketId, byMetric);
    }
    return map;
  }

  private async saveClock(tx: Tx, ticketId: string, metric: Metric, clock: ClockState) {
    const values = {
      targetMinutes: clock.targetMinutes,
      businessHoursOnly: clock.businessHoursOnly,
      elapsedMinutes: clock.elapsedMinutes,
      runningSince: clock.runningSince,
      dueAt: clock.dueAt,
      completedAt: clock.completedAt,
      breached: clock.breached,
    };
    await tx
      .insert(slaClocks)
      .values({ ticketId, metric, ...values })
      .onConflictDoUpdate({ target: [slaClocks.ticketId, slaClocks.metric], set: values });
  }

  /** Convierte tickets en DTO con el estado del SLA calculado en este momento. */
  private async toDtos(rows: TicketRow[], executor: Database | Tx = this.db): Promise<TicketDto[]> {
    const clocks = await this.loadClocks(
      executor,
      rows.map((r) => r.id),
    );
    const calendars = new Map<string, Calendar>();
    for (const clientId of new Set(rows.map((r) => r.clientId))) {
      calendars.set(clientId, await this.clients.calendar(clientId));
    }
    const now = new Date();
    return rows.map((row) => {
      const calendar = calendars.get(row.clientId)!;
      const byMetric = clocks.get(row.id);
      const view = (metric: Metric): Schema<'SlaClock'> | null => {
        const clock = byMetric?.get(metric);
        if (!clock) return null;
        return {
          targetMinutes: clock.targetMinutes,
          businessHoursOnly: clock.businessHoursOnly,
          consumedMinutes: consumedMinutes(clock, now, calendar),
          progress: clockProgress(clock, now, calendar),
          dueAt: clock.dueAt?.toISOString() ?? null,
          completedAt: clock.completedAt?.toISOString() ?? null,
          status: clockStatus(clock, now, calendar),
        };
      };
      return {
        id: row.id,
        code: code(row),
        number: row.number,
        projectId: row.projectId,
        clientId: row.clientId,
        type: row.type,
        priority: row.priority,
        status: row.status,
        title: row.title,
        description: row.description,
        module: row.module,
        requesterId: row.requesterId,
        assigneeId: row.assigneeId,
        firstRespondedAt: row.firstRespondedAt?.toISOString() ?? null,
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        closedAt: row.closedAt?.toISOString() ?? null,
        sla: { firstResponse: view('first_response'), resolution: view('resolution') },
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
}

function code(row: Pick<TicketRow, 'number'>): string {
  return `GT-${row.number}`;
}

/** Código visible del ticket, por ejemplo GT-1042. */
export const ticketCode = code;

function resourceOf(row: TicketRow) {
  return { projectId: row.projectId, clientId: row.clientId, ownerId: row.requesterId };
}

export function clockFromRow(row: SlaClockRow): ClockState {
  return {
    targetMinutes: row.targetMinutes,
    businessHoursOnly: row.businessHoursOnly,
    elapsedMinutes: row.elapsedMinutes,
    runningSince: row.runningSince,
    dueAt: row.dueAt,
    completedAt: row.completedAt,
    breached: row.breached,
  };
}

function eventPayload(row: TicketRow, actorId: string) {
  return {
    ticketId: row.id,
    code: code(row),
    title: row.title,
    priority: row.priority,
    status: row.status,
    projectId: row.projectId,
    clientId: row.clientId,
    requesterId: row.requesterId,
    assigneeId: row.assigneeId,
    actorId,
  };
}

function toCommentDto(row: typeof ticketComments.$inferSelect): Schema<'Comment'> {
  return {
    id: row.id,
    ticketId: row.ticketId,
    authorId: row.authorId,
    body: row.body,
    visibility: row.visibility,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Menciones con formato @correo (por ejemplo @ana.perez@go-scm.com). */
function extractMentions(body: string): string[] {
  return [
    ...new Set([...body.matchAll(/@([\w.+-]+@[\w-]+\.[\w.-]+)/g)].map((m) => m[1]!.toLowerCase())),
  ];
}
