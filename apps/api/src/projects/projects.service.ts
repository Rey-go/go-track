import type { Schema } from '@go-track/contracts';
import {
  contracts,
  type Database,
  newId,
  projectMembers,
  projects,
  type ProjectRow,
  userRoles,
  users,
} from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { assertAllowed, assertMinScope, scopeCondition, allows } from '../auth/scope.js';
import { escapeLike, pick } from '../clients/clients.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { checkIfMatch, etagOf } from '../common/versioning.js';
import { DB } from '../database/database.module.js';

type ProjectDto = Schema<'Project'>;
type MemberRole = Schema<'MemberRole'>;

/** Roles de proyecto que pueden atender tickets. */
export const INTERNAL_MEMBER_ROLES: MemberRole[] = ['pm', 'consultant', 'support'];

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClientsService) private readonly clients: ClientsService,
  ) {}

  async list(
    principal: Principal,
    query: {
      limit: number;
      cursor?: string;
      clientId?: string;
      status?: Schema<'ProjectStatus'>;
      q?: string;
    },
  ) {
    const filters: SQL[] = [];
    const scope = scopeCondition(principal, 'projects:read', {
      clientId: projects.clientId,
      projectId: projects.id,
    });
    if (scope) filters.push(scope);
    if (query.clientId) filters.push(eq(projects.clientId, query.clientId));
    if (query.status) filters.push(eq(projects.status, query.status));
    if (query.q) {
      const term = `%${escapeLike(query.q)}%`;
      filters.push(or(ilike(projects.name, term), ilike(projects.code, term))!);
    }
    const after = decodeCursor(query.cursor);
    if (after) filters.push(gt(projects.id, after));
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(...filters))
      .orderBy(asc(projects.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      data: page.map(toProjectDto),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }

  async get(principal: Principal, id: string) {
    const row = await this.visible(principal, id);
    return { project: toProjectDto(row), etag: etagOf(row) };
  }

  async create(
    principal: Principal,
    body: Schema<'CreateProjectRequest'>,
    ip: string,
  ): Promise<ProjectDto> {
    const client = await this.clients.find(body.clientId);
    if (!client || !this.clients.canSee(principal, body.clientId))
      throw Problem.notFound('El cliente no existe');
    assertAllowed(principal, 'projects:create', { clientId: body.clientId });
    if (client.status !== 'active')
      throw Problem.conflict('client_inactive', 'El cliente está inactivo');
    await this.checkContract(body.contractId, body.clientId);
    checkDates(body.startDate, body.endDate);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(projects)
          .values({
            id: newId(),
            clientId: body.clientId,
            contractId: body.contractId ?? null,
            code: body.code.toUpperCase(),
            name: body.name.trim(),
            description: body.description ?? null,
            methodology: body.methodology ?? 'sap_activate',
            startDate: body.startDate ?? null,
            endDate: body.endDate ?? null,
          })
          .returning();
        await this.audit.record(
          {
            actorId: principal.id,
            action: 'project.created',
            entityType: 'project',
            entityId: row!.id,
            after: { code: row!.code, clientId: row!.clientId },
            ip,
          },
          tx,
        );
        return toProjectDto(row!);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'projects_code_idx'))
        throw Problem.conflict('project_code_exists', 'Ya existe un proyecto con ese código');
      throw error;
    }
  }

  async update(
    principal: Principal,
    id: string,
    body: Schema<'UpdateProjectRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ) {
    const row = await this.visible(principal, id);
    this.assertCanManage(principal, row);
    checkIfMatch(row, ifMatch);
    if (body.contractId !== undefined)
      await this.checkContract(body.contractId ?? undefined, row.clientId);
    const changes: Partial<ProjectRow> = {};
    for (const key of [
      'contractId',
      'name',
      'description',
      'methodology',
      'status',
      'health',
      'healthNote',
      'startDate',
      'endDate',
    ] as const) {
      if (body[key] !== undefined) (changes as Record<string, unknown>)[key] = body[key];
    }
    if (typeof changes.name === 'string') changes.name = changes.name.trim();
    checkDates(
      changes.startDate ?? row.startDate ?? undefined,
      changes.endDate ?? row.endDate ?? undefined,
    );

    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(projects)
        .set({ ...changes, updatedAt: new Date(), version: sql`${projects.version} + 1` })
        .where(and(eq(projects.id, id), eq(projects.version, row.version)))
        .returning();
      if (!updated) throw Problem.preconditionFailed();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'project.updated',
          entityType: 'project',
          entityId: id,
          before: pick(row, Object.keys(changes)),
          after: changes,
          ip,
        },
        tx,
      );
      return { project: toProjectDto(updated), etag: etagOf(updated) };
    });
  }

  async members(principal: Principal, id: string) {
    await this.visible(principal, id);
    return { data: await this.memberRows(id) };
  }

  async setMembers(
    principal: Principal,
    id: string,
    members: Schema<'SetMembersRequest'>['members'],
    ip: string,
  ) {
    const row = await this.visible(principal, id);
    this.assertCanManage(principal, row);
    const ids = members.map((m) => m.userId);
    if (new Set(ids).size !== ids.length) {
      throw Problem.badRequest('Hay usuarios repetidos', [
        { path: 'body.members', message: 'Usuarios repetidos' },
      ]);
    }

    if (ids.length) {
      const found = await this.db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(inArray(users.id, ids));
      const external = new Set(
        (
          await this.db
            .select({ userId: userRoles.userId })
            .from(userRoles)
            .where(and(inArray(userRoles.userId, ids), eq(userRoles.role, 'client')))
        ).map((r) => r.userId),
      );
      const status = new Map(found.map((f) => [f.id, f.status]));
      const errors = members.flatMap((m, i) => {
        const s = status.get(m.userId);
        if (!s || s === 'deactivated')
          return [
            { path: `body.members.${i}.userId`, message: 'Usuario inexistente o desactivado' },
          ];
        if (external.has(m.userId) !== (m.role === 'client')) {
          return [
            {
              path: `body.members.${i}.role`,
              message:
                'Los usuarios del cliente solo pueden tener el rol de proyecto "client" (y viceversa)',
            },
          ];
        }
        return [];
      });
      if (errors.length) throw Problem.badRequest('Miembros inválidos', errors);
    }

    const before = await this.memberRows(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, id));
      if (members.length) {
        await tx
          .insert(projectMembers)
          .values(
            members.map((m) => ({
              projectId: id,
              userId: m.userId,
              role: m.role,
              allocationPct: m.allocationPct ?? null,
            })),
          );
      }
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'project.members_changed',
          entityType: 'project',
          entityId: id,
          before: { members: before.map((m) => ({ userId: m.userId, role: m.role })) },
          after: { members: members.map((m) => ({ userId: m.userId, role: m.role })) },
          ip,
        },
        tx,
      );
    });
    return { data: await this.memberRows(id) };
  }

  /** Rol del usuario dentro del proyecto, si es miembro. */
  async memberRole(projectId: string, userId: string): Promise<MemberRole | undefined> {
    const [row] = await this.db
      .select({ role: projectMembers.role })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
    return row?.role;
  }

  find(id: string) {
    return this.db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .then((r) => r[0]);
  }

  async visible(principal: Principal, id: string): Promise<ProjectRow> {
    const row = await this.find(id);
    if (
      !row ||
      !allows(principal, 'projects:read', { projectId: row.id, clientId: row.clientId })
    ) {
      throw Problem.notFound('El proyecto no existe');
    }
    return row;
  }

  /** Editar un proyecto exige `projects:manage` con alcance de proyecto o superior. */
  private assertCanManage(principal: Principal, row: ProjectRow) {
    assertMinScope(principal, 'projects:manage', 'project');
    assertAllowed(principal, 'projects:manage', { projectId: row.id, clientId: row.clientId });
  }

  private async checkContract(contractId: string | undefined, clientId: string) {
    if (!contractId) return;
    const [contract] = await this.db.select().from(contracts).where(eq(contracts.id, contractId));
    if (!contract || contract.clientId !== clientId) {
      throw Problem.badRequest('Contrato inválido', [
        { path: 'body.contractId', message: 'El contrato no pertenece al cliente' },
      ]);
    }
  }

  private async memberRows(projectId: string) {
    return this.db
      .select({
        userId: projectMembers.userId,
        displayName: users.displayName,
        email: users.email,
        role: projectMembers.role,
        allocationPct: projectMembers.allocationPct,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(eq(projectMembers.projectId, projectId))
      .orderBy(asc(users.displayName));
  }
}

function checkDates(start: string | null | undefined, end: string | null | undefined) {
  if (start && end && end < start) {
    throw Problem.badRequest('Fechas inválidas', [
      { path: 'body.endDate', message: 'Debe ser posterior al inicio' },
    ]);
  }
}

export function toProjectDto(row: ProjectRow): ProjectDto {
  return {
    id: row.id,
    clientId: row.clientId,
    contractId: row.contractId,
    code: row.code,
    name: row.name,
    description: row.description,
    methodology: row.methodology,
    status: row.status,
    health: row.health,
    healthNote: row.healthNote,
    startDate: row.startDate,
    endDate: row.endDate,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
