import type { Schema } from '@go-track/contracts';
import { contracts, type ContractRow, type Database, newId, slaPolicies } from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { allowsOnClient, assertAllowed } from '../auth/scope.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { Problem } from '../common/problem.js';
import { DB } from '../database/database.module.js';
import { ClientsService, pick } from './clients.service.js';

type ContractDto = Schema<'Contract'>;
type Priority = Schema<'Priority'>;

const PRIORITY_ORDER: Priority[] = ['P1', 'P2', 'P3', 'P4'];

@Injectable()
export class ContractsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClientsService) private readonly clients: ClientsService,
  ) {}

  async list(principal: Principal, clientId: string) {
    await this.visibleClient(principal, clientId);
    const rows = await this.db
      .select()
      .from(contracts)
      .where(eq(contracts.clientId, clientId))
      .orderBy(asc(contracts.code));
    return { data: rows.map(toContractDto) };
  }

  async get(principal: Principal, id: string): Promise<ContractDto> {
    return toContractDto(await this.visibleContract(principal, id));
  }

  async create(
    principal: Principal,
    clientId: string,
    body: Schema<'CreateContractRequest'>,
    ip: string,
  ) {
    await this.visibleClient(principal, clientId);
    assertAllowed(principal, 'clients:manage', { clientId });
    if (body.endDate && body.endDate < body.startDate) {
      throw Problem.badRequest('Fechas inválidas', [
        { path: 'body.endDate', message: 'Debe ser posterior al inicio' },
      ]);
    }
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(contracts)
          .values({
            id: newId(),
            clientId,
            code: body.code.toUpperCase(),
            name: body.name.trim(),
            type: body.type,
            startDate: body.startDate,
            endDate: body.endDate ?? null,
            hourBank: body.hourBank ?? null,
            currency: body.currency,
          })
          .returning();
        await this.audit.record(
          {
            actorId: principal.id,
            action: 'contract.created',
            entityType: 'contract',
            entityId: row!.id,
            after: { code: row!.code, clientId },
            ip,
          },
          tx,
        );
        return toContractDto(row!);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'contracts_code_idx'))
        throw Problem.conflict('contract_code_exists', 'Ya existe un contrato con ese código');
      throw error;
    }
  }

  async update(
    principal: Principal,
    id: string,
    body: Schema<'UpdateContractRequest'>,
    ip: string,
  ) {
    const row = await this.visibleContract(principal, id);
    assertAllowed(principal, 'clients:manage', { clientId: row.clientId });
    const changes: Partial<ContractRow> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.endDate !== undefined) changes.endDate = body.endDate;
    if (body.hourBank !== undefined) changes.hourBank = body.hourBank;
    if (body.status !== undefined) changes.status = body.status;
    if (changes.endDate && changes.endDate < row.startDate) {
      throw Problem.badRequest('Fechas inválidas', [
        { path: 'body.endDate', message: 'Debe ser posterior al inicio' },
      ]);
    }
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(contracts)
        .set({ ...changes, updatedAt: new Date(), version: sql`${contracts.version} + 1` })
        .where(eq(contracts.id, id))
        .returning();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'contract.updated',
          entityType: 'contract',
          entityId: id,
          before: pick(row, Object.keys(changes)),
          after: changes,
          ip,
        },
        tx,
      );
      return toContractDto(updated!);
    });
  }

  async slaPolicies(principal: Principal, contractId: string) {
    const contract = await this.visibleContract(principal, contractId);
    if (!allowsOnClient(principal, 'sla:read', contract.clientId)) {
      throw Problem.forbidden(
        'missing_permission',
        'Necesitas el permiso sla:read sobre este cliente',
      );
    }
    return { data: await this.policyRows(contractId) };
  }

  async setSlaPolicies(
    principal: Principal,
    contractId: string,
    policies: Schema<'SlaPolicy'>[],
    ip: string,
  ) {
    const contract = await this.visibleContract(principal, contractId);
    assertAllowed(principal, 'sla:manage', { clientId: contract.clientId });
    const priorities = new Set(policies.map((p) => p.priority));
    if (priorities.size !== policies.length) {
      throw Problem.badRequest('Hay prioridades repetidas', [
        { path: 'body.policies', message: 'Una política por prioridad' },
      ]);
    }
    for (const [i, p] of policies.entries()) {
      if (p.resolutionMinutes < p.firstResponseMinutes) {
        throw Problem.badRequest('Política inválida', [
          {
            path: `body.policies.${i}.resolutionMinutes`,
            message: 'Debe ser mayor o igual a la primera respuesta',
          },
        ]);
      }
    }
    const before = await this.policyRows(contractId);
    await this.db.transaction(async (tx) => {
      await tx.delete(slaPolicies).where(eq(slaPolicies.contractId, contractId));
      if (policies.length)
        await tx.insert(slaPolicies).values(policies.map((p) => ({ contractId, ...p })));
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'sla.policies_changed',
          entityType: 'contract',
          entityId: contractId,
          before: { policies: before },
          after: { policies },
          ip,
        },
        tx,
      );
    });
    return { data: await this.policyRows(contractId) };
  }

  /** Política de SLA vigente para un contrato y prioridad. */
  async policyFor(contractId: string | null, priority: Priority) {
    if (!contractId) return undefined;
    const [row] = await this.db
      .select()
      .from(slaPolicies)
      .where(and(eq(slaPolicies.contractId, contractId), eq(slaPolicies.priority, priority)));
    return row;
  }

  findRaw(id: string) {
    return this.db
      .select()
      .from(contracts)
      .where(eq(contracts.id, id))
      .then((r) => r[0]);
  }

  private async policyRows(contractId: string) {
    const rows = await this.db
      .select()
      .from(slaPolicies)
      .where(eq(slaPolicies.contractId, contractId));
    return rows
      .map(({ priority, firstResponseMinutes, resolutionMinutes, businessHoursOnly }) => ({
        priority,
        firstResponseMinutes,
        resolutionMinutes,
        businessHoursOnly,
      }))
      .sort((a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority));
  }

  private async visibleClient(principal: Principal, clientId: string) {
    const client = await this.clients.find(clientId);
    if (!client || !this.clients.canSee(principal, clientId))
      throw Problem.notFound('El cliente no existe');
    return client;
  }

  private async visibleContract(principal: Principal, id: string) {
    const row = await this.findRaw(id);
    if (!row || !this.clients.canSee(principal, row.clientId))
      throw Problem.notFound('El contrato no existe');
    return row;
  }
}

export function toContractDto(row: ContractRow): ContractDto {
  return {
    id: row.id,
    clientId: row.clientId,
    code: row.code,
    name: row.name,
    type: row.type,
    startDate: row.startDate,
    endDate: row.endDate,
    hourBank: row.hourBank,
    currency: row.currency,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
