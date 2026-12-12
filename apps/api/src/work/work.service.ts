import { can, type Permission } from '@go-track/auth';
import type { Schema } from '@go-track/contracts';
import {
  contracts,
  type Database,
  newId,
  projectPhases,
  type PhaseRow,
  type ProjectRow,
  slaClocks,
  tasks,
  type TaskRow,
  tickets,
  timeEntries,
} from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { allows, assertAllowed, assertMinScope } from '../auth/scope.js';
import { Problem } from '../common/problem.js';
import { checkIfMatch, etagOf } from '../common/versioning.js';
import { DB } from '../database/database.module.js';
import { INTERNAL_MEMBER_ROLES, ProjectsService } from '../projects/projects.service.js';

type TaskDto = Schema<'Task'>;

@Injectable()
export class WorkService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Fases
  // ---------------------------------------------------------------------------

  async phases(principal: Principal, projectId: string) {
    await this.projects.visible(principal, projectId);
    const rows = await this.db
      .select()
      .from(projectPhases)
      .where(eq(projectPhases.projectId, projectId))
      .orderBy(asc(projectPhases.position), asc(projectPhases.id));
    return { data: rows.map(toPhaseDto) };
  }

  async createPhase(
    principal: Principal,
    projectId: string,
    body: Schema<'CreatePhaseRequest'>,
    ip: string,
  ) {
    const project = await this.projects.visible(principal, projectId);
    this.assertManager(principal, project);
    checkDates(body.startDate, body.endDate);
    const [{ next }] = (await this.db
      .select({ next: sql<number>`coalesce(max(${projectPhases.position}) + 1, 0)::int` })
      .from(projectPhases)
      .where(eq(projectPhases.projectId, projectId))) as [{ next: number }];
    const [row] = await this.db
      .insert(projectPhases)
      .values({
        id: newId(),
        projectId,
        name: body.name.trim(),
        position: body.position ?? next,
        startDate: body.startDate ?? null,
        endDate: body.endDate ?? null,
      })
      .returning();
    await this.audit.record({
      actorId: principal.id,
      action: 'phase.created',
      entityType: 'project',
      entityId: projectId,
      after: { phaseId: row!.id, name: row!.name },
      ip,
    });
    return toPhaseDto(row!);
  }

  async updatePhase(
    principal: Principal,
    phaseId: string,
    body: Schema<'UpdatePhaseRequest'>,
    ip: string,
  ) {
    const { phase, project } = await this.visiblePhase(principal, phaseId);
    this.assertManager(principal, project);
    const changes: Partial<PhaseRow> = {};
    for (const key of ['name', 'position', 'status', 'startDate', 'endDate'] as const) {
      if (body[key] !== undefined) (changes as Record<string, unknown>)[key] = body[key];
    }
    checkDates(changes.startDate ?? phase.startDate, changes.endDate ?? phase.endDate);
    const [row] = await this.db
      .update(projectPhases)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(projectPhases.id, phaseId))
      .returning();
    await this.audit.record({
      actorId: principal.id,
      action: 'phase.updated',
      entityType: 'project',
      entityId: project.id,
      after: { phaseId, ...changes },
      ip,
    });
    return toPhaseDto(row!);
  }

  async deletePhase(principal: Principal, phaseId: string, ip: string) {
    const { project } = await this.visiblePhase(principal, phaseId);
    this.assertManager(principal, project);
    await this.db.delete(projectPhases).where(eq(projectPhases.id, phaseId));
    await this.audit.record({
      actorId: principal.id,
      action: 'phase.deleted',
      entityType: 'project',
      entityId: project.id,
      before: { phaseId },
      ip,
    });
  }

  // ---------------------------------------------------------------------------
  // Tareas
  // ---------------------------------------------------------------------------

  async tasks(
    principal: Principal,
    projectId: string,
    query: {
      phaseId?: string;
      assigneeId?: string;
      status?: Schema<'TaskStatus'>;
      deliverable?: boolean;
    },
  ) {
    await this.projects.visible(principal, projectId);
    const filters = [eq(tasks.projectId, projectId)];
    if (query.phaseId) filters.push(eq(tasks.phaseId, query.phaseId));
    if (query.assigneeId)
      filters.push(
        eq(tasks.assigneeId, query.assigneeId === 'me' ? principal.id : query.assigneeId),
      );
    if (query.status) filters.push(eq(tasks.status, query.status));
    if (query.deliverable !== undefined) filters.push(eq(tasks.deliverable, query.deliverable));
    if (query.assigneeId && query.assigneeId !== 'me' && !UUID.test(query.assigneeId)) {
      throw Problem.badRequest('Filtro inválido', [
        { path: 'query.assigneeId', message: 'Usa un ID de usuario o "me"' },
      ]);
    }
    const rows = await this.db
      .select()
      .from(tasks)
      .where(and(...filters))
      .orderBy(asc(tasks.dueDate), asc(tasks.id));
    return { data: rows.map(toTaskDto) };
  }

  async getTask(principal: Principal, taskId: string) {
    const { task } = await this.visibleTask(principal, taskId);
    return { task: toTaskDto(task), etag: etagOf(task) };
  }

  async createTask(
    principal: Principal,
    projectId: string,
    body: Schema<'CreateTaskRequest'>,
    ip: string,
  ) {
    const project = await this.projects.visible(principal, projectId);
    this.assertManager(principal, project);
    if (body.phaseId) await this.checkPhase(body.phaseId, projectId);
    if (body.assigneeId) await this.checkAssignee(projectId, body.assigneeId);
    const [row] = await this.db
      .insert(tasks)
      .values({
        id: newId(),
        projectId,
        phaseId: body.phaseId ?? null,
        title: body.title.trim(),
        description: body.description ?? null,
        assigneeId: body.assigneeId ?? null,
        dueDate: body.dueDate ?? null,
        estimateMinutes: body.estimateMinutes ?? null,
        deliverable: body.deliverable ?? false,
        deliverableStatus: body.deliverable ? 'pending' : null,
      })
      .returning();
    await this.audit.record({
      actorId: principal.id,
      action: 'task.created',
      entityType: 'task',
      entityId: row!.id,
      after: { projectId, title: row!.title },
      ip,
    });
    return toTaskDto(row!);
  }

  async updateTask(
    principal: Principal,
    taskId: string,
    body: Schema<'UpdateTaskRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ) {
    const { task, project } = await this.visibleTask(principal, taskId);
    const keys = Object.keys(body);
    const isManager = this.isManager(principal, project);
    const ownStatusChange =
      task.assigneeId === principal.id &&
      keys.every((k) => k === 'status') &&
      can(principal.roles, 'projects:manage');
    if (!isManager && !ownStatusChange) {
      throw Problem.forbidden(
        'missing_permission',
        'Solo puedes cambiar el estado de tus propias tareas',
      );
    }
    checkIfMatch(task, ifMatch);
    if (body.phaseId) await this.checkPhase(body.phaseId, project.id);
    if (body.assigneeId) await this.checkAssignee(project.id, body.assigneeId);

    const changes: Partial<TaskRow> = {};
    for (const key of [
      'phaseId',
      'title',
      'description',
      'assigneeId',
      'status',
      'dueDate',
      'estimateMinutes',
      'deliverable',
      'deliverableStatus',
    ] as const) {
      if (body[key] !== undefined) (changes as Record<string, unknown>)[key] = body[key];
    }
    if (changes.deliverable === false) changes.deliverableStatus = null;
    if (changes.deliverable === true && !task.deliverable && !changes.deliverableStatus)
      changes.deliverableStatus = 'pending';
    if (changes.deliverableStatus && !(changes.deliverable ?? task.deliverable)) {
      throw Problem.badRequest('La tarea no es un entregable', [
        { path: 'body.deliverableStatus', message: 'Marca la tarea como entregable primero' },
      ]);
    }

    const [row] = await this.db
      .update(tasks)
      .set({ ...changes, updatedAt: new Date(), version: sql`${tasks.version} + 1` })
      .where(and(eq(tasks.id, taskId), eq(tasks.version, task.version)))
      .returning();
    if (!row) throw Problem.preconditionFailed();
    await this.audit.record({
      actorId: principal.id,
      action: changes.deliverableStatus ? 'deliverable.status_changed' : 'task.updated',
      entityType: 'task',
      entityId: taskId,
      before: Object.fromEntries(Object.keys(changes).map((k) => [k, task[k as keyof TaskRow]])),
      after: changes,
      ip,
    });
    return { task: toTaskDto(row), etag: etagOf(row) };
  }

  // ---------------------------------------------------------------------------
  // Resumen
  // ---------------------------------------------------------------------------

  async summary(principal: Principal, projectId: string): Promise<Schema<'ProjectSummary'>> {
    const project = await this.projects.visible(principal, projectId);
    const today = new Date().toISOString().slice(0, 10);

    const [taskStats] = await this.db
      .select({
        total: sql<number>`count(*) filter (where not ${tasks.deliverable})::int`,
        done: sql<number>`count(*) filter (where not ${tasks.deliverable} and ${tasks.status} = 'done')::int`,
        blocked: sql<number>`count(*) filter (where ${tasks.status} = 'blocked')::int`,
        overdue: sql<number>`count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueDate} < ${today})::int`,
        deliverables: sql<number>`count(*) filter (where ${tasks.deliverable})::int`,
        approved: sql<number>`count(*) filter (where ${tasks.deliverableStatus} = 'approved')::int`,
        inReview: sql<number>`count(*) filter (where ${tasks.deliverableStatus} = 'in_review')::int`,
      })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));

    const openStatuses = ['new', 'assigned', 'in_progress', 'waiting_customer'] as const;
    const [ticketStats] = await this.db
      .select({
        open: sql<number>`count(distinct ${tickets.id}) filter (where ${tickets.status} in ${openStatuses})::int`,
        atRisk: sql<number>`count(distinct ${tickets.id}) filter (where ${tickets.status} in ${openStatuses} and ${slaClocks.completedAt} is null and ${slaClocks.alertLevel} >= 75 and (${slaClocks.dueAt} is null or ${slaClocks.dueAt} >= now()))::int`,
        breached: sql<number>`count(distinct ${tickets.id}) filter (where ${slaClocks.breached} or (${slaClocks.completedAt} is null and ${slaClocks.dueAt} < now()))::int`,
      })
      .from(tickets)
      .leftJoin(slaClocks, eq(slaClocks.ticketId, tickets.id))
      .where(eq(tickets.projectId, projectId));

    let hours: Schema<'ProjectSummary'>['hours'] = null;
    if (allows(principal, 'time:read-summary', { projectId, clientId: project.clientId })) {
      const [time] = await this.db
        .select({
          approved: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.status} = 'approved'), 0)::int`,
          pending: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.status} = 'submitted'), 0)::int`,
        })
        .from(timeEntries)
        .where(eq(timeEntries.projectId, projectId));
      const bank = project.contractId
        ? (
            await this.db
              .select({ hourBank: contracts.hourBank })
              .from(contracts)
              .where(eq(contracts.id, project.contractId))
          )[0]?.hourBank
        : null;
      const bankMinutes = bank ? bank * 60 : null;
      hours = {
        approvedMinutes: time!.approved,
        pendingMinutes: time!.pending,
        bankMinutes,
        bankUsedPct: bankMinutes ? Math.round((time!.approved / bankMinutes) * 100) : null,
      };
    }

    const t = taskStats!;
    return {
      projectId,
      tasks: {
        total: t.total,
        done: t.done,
        blocked: t.blocked,
        overdue: t.overdue,
        progress: t.total ? Math.round((t.done / t.total) * 100) : 0,
      },
      deliverables: { total: t.deliverables, approved: t.approved, inReview: t.inReview },
      tickets: ticketStats!,
      hours,
    };
  }

  // ---------------------------------------------------------------------------
  // Auxiliares
  // ---------------------------------------------------------------------------

  async findTask(taskId: string) {
    return (await this.db.select().from(tasks).where(eq(tasks.id, taskId)))[0];
  }

  private isManager(principal: Principal, project: ProjectRow): boolean {
    const permission: Permission = 'projects:manage';
    try {
      assertMinScope(principal, permission, 'project');
    } catch {
      return false;
    }
    return allows(principal, permission, { projectId: project.id, clientId: project.clientId });
  }

  private assertManager(principal: Principal, project: ProjectRow) {
    assertMinScope(principal, 'projects:manage', 'project');
    assertAllowed(principal, 'projects:manage', {
      projectId: project.id,
      clientId: project.clientId,
    });
  }

  private async visiblePhase(principal: Principal, phaseId: string) {
    const [phase] = await this.db.select().from(projectPhases).where(eq(projectPhases.id, phaseId));
    if (!phase) throw Problem.notFound('La fase no existe');
    const project = await this.projects.visible(principal, phase.projectId).catch(() => {
      throw Problem.notFound('La fase no existe');
    });
    return { phase, project };
  }

  private async visibleTask(principal: Principal, taskId: string) {
    const task = await this.findTask(taskId);
    if (!task) throw Problem.notFound('La tarea no existe');
    const project = await this.projects.visible(principal, task.projectId).catch(() => {
      throw Problem.notFound('La tarea no existe');
    });
    return { task, project };
  }

  private async checkPhase(phaseId: string, projectId: string) {
    const [phase] = await this.db
      .select({ id: projectPhases.id })
      .from(projectPhases)
      .where(and(eq(projectPhases.id, phaseId), eq(projectPhases.projectId, projectId)));
    if (!phase)
      throw Problem.badRequest('Fase inválida', [
        { path: 'body.phaseId', message: 'La fase no pertenece al proyecto' },
      ]);
  }

  private async checkAssignee(projectId: string, userId: string) {
    const role = await this.projects.memberRole(projectId, userId);
    if (!role || !INTERNAL_MEMBER_ROLES.includes(role)) {
      throw Problem.badRequest('Responsable inválido', [
        { path: 'body.assigneeId', message: 'Debe ser miembro interno del proyecto' },
      ]);
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkDates(start: string | null | undefined, end: string | null | undefined) {
  if (start && end && end < start) {
    throw Problem.badRequest('Fechas inválidas', [
      { path: 'body.endDate', message: 'Debe ser posterior al inicio' },
    ]);
  }
}

export function toPhaseDto(row: PhaseRow): Schema<'Phase'> {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    position: row.position,
    status: row.status,
    startDate: row.startDate,
    endDate: row.endDate,
  };
}

export function toTaskDto(row: TaskRow): TaskDto {
  return {
    id: row.id,
    projectId: row.projectId,
    phaseId: row.phaseId,
    title: row.title,
    description: row.description,
    assigneeId: row.assigneeId,
    status: row.status,
    dueDate: row.dueDate,
    estimateMinutes: row.estimateMinutes,
    deliverable: row.deliverable,
    deliverableStatus: row.deliverableStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
