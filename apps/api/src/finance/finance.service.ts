import type { Schema } from '@go-track/contracts';
import {
  billingMilestones,
  contracts,
  type Database,
  type InvoiceRow,
  invoices,
  type MilestoneRow,
  newId,
  type PaymentRow,
  payments,
  type ProjectRow,
  projectMembers,
  projectRates,
  tasks,
  userCosts,
  users,
} from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { allows, assertAllowed, assertMinScope, scopeCondition } from '../auth/scope.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { formatMoney, fromCents, toCents, today } from '../common/money.js';
import { OutboxService } from '../common/outbox.service.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { checkIfMatch, etagOf } from '../common/versioning.js';
import { DB } from '../database/database.module.js';
import { ProjectsService } from '../projects/projects.service.js';

type MilestoneDto = Schema<'BillingMilestone'>;
type InvoiceDto = Schema<'Invoice'>;
type InvoiceDetailDto = Schema<'InvoiceDetail'>;

const OPEN_INVOICE = ['issued', 'partially_paid'] as const;
const LOCKED_MILESTONE = ['invoiced', 'partially_paid', 'paid'] as const;

export interface InvoiceListQuery {
  limit: number;
  cursor?: string;
  clientId?: string;
  projectId?: string;
  status?: Schema<'InvoiceStatus'>;
  overdue?: boolean | string;
}

@Injectable()
export class FinanceService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Tarifas del proyecto
  // ---------------------------------------------------------------------------

  async rates(principal: Principal, projectId: string): Promise<Schema<'ProjectRateList'>> {
    const project = await this.projects.visible(principal, projectId);
    assertAllowed(principal, 'rates:read', resourceOf(project));
    return this.rateList(project);
  }

  async setRates(
    principal: Principal,
    projectId: string,
    body: Schema<'SetProjectRatesRequest'>,
    ip: string,
  ): Promise<Schema<'ProjectRateList'>> {
    const project = await this.projects.visible(principal, projectId);
    assertAllowed(principal, 'billing:manage', resourceOf(project));
    await this.currencyOf(project);

    const seen = new Set<string>();
    body.rates.forEach((rate, i) => {
      const key = `${rate.userId ?? '*'}|${rate.validFrom}`;
      if (seen.has(key)) {
        throw Problem.badRequest('Tarifas repetidas', [
          { path: `body.rates.${i}`, message: 'Ya hay una tarifa para esa persona y fecha' },
        ]);
      }
      seen.add(key);
    });
    const userIds = [
      ...new Set(body.rates.map((r) => r.userId).filter((id): id is string => !!id)),
    ];
    if (userIds.length) {
      const members = await this.db
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(eq(projectMembers.projectId, projectId), inArray(projectMembers.userId, userIds)),
        );
      const memberIds = new Set(members.map((m) => m.userId));
      const missing = body.rates.findIndex((r) => r.userId && !memberIds.has(r.userId));
      if (missing >= 0) {
        throw Problem.badRequest('Persona inválida', [
          { path: `body.rates.${missing}.userId`, message: 'No es miembro del proyecto' },
        ]);
      }
    }

    const before = await this.rateList(project);
    await this.db.transaction(async (tx) => {
      await tx.delete(projectRates).where(eq(projectRates.projectId, projectId));
      if (body.rates.length) {
        await tx.insert(projectRates).values(
          body.rates.map((rate) => ({
            id: newId(),
            projectId,
            userId: rate.userId ?? null,
            hourlyRate: formatMoney(rate.hourlyRate),
            validFrom: rate.validFrom,
          })),
        );
      }
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'project.rates_changed',
          entityType: 'project',
          entityId: projectId,
          before: { rates: before.data },
          after: { rates: body.rates },
          ip,
        },
        tx,
      );
    });
    return this.rateList(project);
  }

  private async rateList(project: ProjectRow): Promise<Schema<'ProjectRateList'>> {
    const rows = await this.db
      .select()
      .from(projectRates)
      .where(eq(projectRates.projectId, project.id))
      .orderBy(sql`${projectRates.userId} nulls first`, asc(projectRates.validFrom));
    return {
      currency: await this.contractCurrency(project),
      data: rows.map((r) => ({
        userId: r.userId,
        hourlyRate: formatMoney(r.hourlyRate),
        validFrom: r.validFrom,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Costos por persona
  // ---------------------------------------------------------------------------

  async costs(principal: Principal, userId: string): Promise<Schema<'UserCostList'>> {
    assertMinScope(principal, 'rates:read', 'global');
    await this.assertUser(userId);
    return this.costList(userId);
  }

  async setCosts(
    principal: Principal,
    userId: string,
    body: Schema<'SetUserCostsRequest'>,
    ip: string,
  ): Promise<Schema<'UserCostList'>> {
    assertMinScope(principal, 'billing:manage', 'global');
    await this.assertUser(userId);
    const dates = body.costs.map((c) => c.validFrom);
    const dup = dates.findIndex((d, i) => dates.indexOf(d) !== i);
    if (dup >= 0) {
      throw Problem.badRequest('Costos repetidos', [
        { path: `body.costs.${dup}.validFrom`, message: 'Ya hay un costo desde esa fecha' },
      ]);
    }
    const before = await this.costList(userId);
    await this.db.transaction(async (tx) => {
      await tx.delete(userCosts).where(eq(userCosts.userId, userId));
      if (body.costs.length) {
        await tx.insert(userCosts).values(
          body.costs.map((c) => ({
            userId,
            validFrom: c.validFrom,
            hourlyCost: formatMoney(c.hourlyCost),
            currency: c.currency,
          })),
        );
      }
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'user.costs_changed',
          entityType: 'user',
          entityId: userId,
          before: { costs: before.data },
          after: { costs: body.costs },
          ip,
        },
        tx,
      );
    });
    return this.costList(userId);
  }

  private async costList(userId: string): Promise<Schema<'UserCostList'>> {
    const rows = await this.db
      .select()
      .from(userCosts)
      .where(eq(userCosts.userId, userId))
      .orderBy(asc(userCosts.validFrom));
    return {
      userId,
      data: rows.map((r) => ({
        hourlyCost: formatMoney(r.hourlyCost),
        currency: r.currency,
        validFrom: r.validFrom,
      })),
    };
  }

  private async assertUser(userId: string) {
    const [row] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!row) throw Problem.notFound('El usuario no existe');
  }

  // ---------------------------------------------------------------------------
  // Hitos de facturación
  // ---------------------------------------------------------------------------

  async milestones(
    principal: Principal,
    projectId: string,
  ): Promise<Schema<'BillingMilestoneList'>> {
    const project = await this.projects.visible(principal, projectId);
    assertAllowed(principal, 'billing:read', resourceOf(project));
    const rows = await this.db
      .select()
      .from(billingMilestones)
      .where(eq(billingMilestones.projectId, projectId))
      .orderBy(asc(billingMilestones.dueDate), asc(billingMilestones.id));
    const amounts = allows(principal, 'rates:read', resourceOf(project));
    return { data: rows.map((row) => toMilestoneDto(row, amounts)) };
  }

  async createMilestone(
    principal: Principal,
    projectId: string,
    body: Schema<'CreateBillingMilestoneRequest'>,
    ip: string,
  ): Promise<MilestoneDto> {
    const project = await this.projects.visible(principal, projectId);
    assertAllowed(principal, 'billing:manage', resourceOf(project));
    const currency = await this.currencyOf(project);
    if (body.taskId) await this.checkTask(body.taskId, projectId, 'body.taskId');

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(billingMilestones)
        .values({
          id: newId(),
          projectId,
          clientId: project.clientId,
          name: body.name.trim(),
          description: body.description ?? null,
          amount: formatMoney(body.amount),
          currency,
          dueDate: body.dueDate,
          taskId: body.taskId ?? null,
        })
        .returning();
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'billing_milestone.created',
          entityType: 'billing_milestone',
          entityId: row!.id,
          after: { projectId, name: row!.name, amount: row!.amount, dueDate: row!.dueDate },
          ip,
        },
        tx,
      );
      return toMilestoneDto(row!, true);
    });
  }

  async updateMilestone(
    principal: Principal,
    milestoneId: string,
    body: Schema<'UpdateBillingMilestoneRequest'>,
    ifMatch: string | undefined,
    ip: string,
  ): Promise<{ milestone: MilestoneDto; etag: string }> {
    const current = await this.visibleMilestone(principal, milestoneId);
    assertAllowed(principal, 'billing:manage', resourceOf(current));
    checkIfMatch(current, ifMatch);
    if ((LOCKED_MILESTONE as readonly string[]).includes(current.status)) {
      throw Problem.conflict(
        'milestone_invoiced',
        'El hito ya está facturado; para cambiarlo hay que anular la factura',
      );
    }
    if (body.taskId) await this.checkTask(body.taskId, current.projectId, 'body.taskId');

    const changes: Partial<MilestoneRow> = {};
    if (body.name !== undefined) changes.name = body.name.trim();
    if (body.description !== undefined) changes.description = body.description;
    if (body.amount !== undefined) changes.amount = formatMoney(body.amount);
    if (body.dueDate !== undefined) changes.dueDate = body.dueDate;
    if (body.taskId !== undefined) changes.taskId = body.taskId;
    if (body.status !== undefined) changes.status = body.status;

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(billingMilestones)
        .set({ ...changes, version: sql`${billingMilestones.version} + 1`, updatedAt: new Date() })
        .where(
          and(
            eq(billingMilestones.id, milestoneId),
            eq(billingMilestones.version, current.version),
          ),
        )
        .returning();
      if (!row) throw Problem.preconditionFailed();
      if (body.status === 'ready' && current.status !== 'ready') {
        await this.outbox.emit(tx, 'billing_milestone.ready', {
          milestoneId,
          projectId: row.projectId,
          clientId: row.clientId,
          name: row.name,
          amount: row.amount,
          currency: row.currency,
          dueDate: row.dueDate,
        });
      }
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'billing_milestone.updated',
          entityType: 'billing_milestone',
          entityId: milestoneId,
          before: pickKeys(current, Object.keys(changes)),
          after: changes,
          ip,
        },
        tx,
      );
      return { milestone: toMilestoneDto(row, true), etag: etagOf(row) };
    });
  }

  private async visibleMilestone(principal: Principal, id: string) {
    const [row] = await this.db
      .select()
      .from(billingMilestones)
      .where(eq(billingMilestones.id, id));
    if (
      !row ||
      !allows(principal, 'projects:read', resourceOf(row)) ||
      !allows(principal, 'billing:read', resourceOf(row))
    ) {
      throw Problem.notFound('El hito no existe');
    }
    return row;
  }

  private async checkTask(taskId: string, projectId: string, path: string) {
    const [task] = await this.db
      .select({ projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, taskId));
    if (!task || task.projectId !== projectId) {
      throw Problem.badRequest('Entregable inválido', [
        { path, message: 'La tarea no pertenece al proyecto' },
      ]);
    }
  }

  // ---------------------------------------------------------------------------
  // Facturas
  // ---------------------------------------------------------------------------

  async listInvoices(
    principal: Principal,
    query: InvoiceListQuery,
  ): Promise<Schema<'InvoicePage'>> {
    const filters: SQL[] = [];
    const scope = scopeCondition(principal, 'billing:read', {
      clientId: invoices.clientId,
      projectId: invoices.projectId,
    });
    if (scope) filters.push(scope);
    if (query.clientId) filters.push(eq(invoices.clientId, query.clientId));
    if (query.projectId) filters.push(eq(invoices.projectId, query.projectId));
    if (query.status) filters.push(eq(invoices.status, query.status));
    if (query.overdue === true || query.overdue === 'true') filters.push(overdueInvoice());
    const after = decodeCursor(query.cursor);
    if (after) filters.push(lt(invoices.id, after));

    const rows = await this.db
      .select()
      .from(invoices)
      .where(and(...filters))
      .orderBy(desc(invoices.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const milestoneIds = await this.milestoneIdsOf(page.map((r) => r.id));
    return {
      data: page.map((row) =>
        toInvoiceDto(row, milestoneIds.get(row.id) ?? [], this.canSeeAmounts(principal, row)),
      ),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }

  async getInvoice(principal: Principal, invoiceId: string): Promise<InvoiceDetailDto> {
    const row = await this.visibleInvoice(principal, invoiceId);
    return this.invoiceDetail(row, this.canSeeAmounts(principal, row));
  }

  async createInvoice(
    principal: Principal,
    body: Schema<'CreateInvoiceRequest'>,
    idempotencyKey: string | undefined,
    ip: string,
  ): Promise<{ status: number; body: InvoiceDetailDto }> {
    const requestHash = IdempotencyService.hash(body);
    const previous = await this.idempotency.lookup<InvoiceDetailDto>(
      principal.id,
      idempotencyKey,
      requestHash,
    );
    if (previous) return previous;

    const project = await this.projects.visible(principal, body.projectId);
    assertAllowed(principal, 'billing:manage', resourceOf(project));
    const currency = await this.currencyOf(project);
    if (!!body.milestoneIds === (body.amount !== undefined)) {
      throw Problem.badRequest('Indica los hitos o el monto de la factura', [
        { path: 'body', message: 'Usa milestoneIds o amount, no ambos ni ninguno' },
      ]);
    }
    if (body.dueDate < body.issueDate) {
      throw Problem.badRequest('Fechas inválidas', [
        { path: 'body.dueDate', message: 'El vencimiento no puede ser anterior a la emisión' },
      ]);
    }

    try {
      return await this.db.transaction(async (tx) => {
        let amountCents = body.amount !== undefined ? toCents(body.amount) : 0;
        let milestones: MilestoneRow[] = [];
        if (body.milestoneIds) {
          milestones = await tx
            .select()
            .from(billingMilestones)
            .where(inArray(billingMilestones.id, body.milestoneIds))
            .for('update');
          body.milestoneIds.forEach((id, i) => {
            const m = milestones.find((x) => x.id === id);
            if (!m || m.projectId !== project.id) {
              throw Problem.badRequest('Hito inválido', [
                { path: `body.milestoneIds.${i}`, message: 'El hito no pertenece al proyecto' },
              ]);
            }
            if (m.status !== 'ready') {
              throw Problem.conflict(
                'milestone_not_ready',
                `El hito "${m.name}" no está listo para facturar`,
              );
            }
          });
          amountCents = milestones.reduce((sum, m) => sum + toCents(m.amount), 0);
        }
        if (amountCents <= 0) {
          throw Problem.badRequest('Monto inválido', [
            { path: 'body.amount', message: 'Debe ser mayor que cero' },
          ]);
        }

        const [row] = await tx
          .insert(invoices)
          .values({
            id: newId(),
            number: body.number.trim(),
            projectId: project.id,
            clientId: project.clientId,
            currency,
            amount: fromCents(amountCents),
            issueDate: body.issueDate,
            dueDate: body.dueDate,
            notes: body.notes ?? null,
            createdBy: principal.id,
          })
          .returning();
        if (milestones.length) {
          await tx
            .update(billingMilestones)
            .set({
              status: 'invoiced',
              invoiceId: row!.id,
              version: sql`${billingMilestones.version} + 1`,
              updatedAt: new Date(),
            })
            .where(inArray(billingMilestones.id, body.milestoneIds!));
        }
        await this.outbox.emit(tx, 'invoice.issued', {
          invoiceId: row!.id,
          number: row!.number,
          projectId: project.id,
          clientId: project.clientId,
          amount: row!.amount,
          currency,
          dueDate: row!.dueDate,
        });
        await this.audit.record(
          {
            actorId: principal.id,
            action: 'invoice.issued',
            entityType: 'invoice',
            entityId: row!.id,
            after: {
              number: row!.number,
              projectId: project.id,
              amount: row!.amount,
              currency,
              milestoneIds: body.milestoneIds ?? [],
            },
            ip,
          },
          tx,
        );
        const detail = await this.invoiceDetail(row!, true, tx);
        await this.idempotency.store(tx, principal.id, idempotencyKey, requestHash, 201, detail);
        return { status: 201, body: detail };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'invoices_number_idx')) {
        throw Problem.conflict('invoice_number_taken', 'Ya existe una factura con ese número');
      }
      throw error;
    }
  }

  async voidInvoice(
    principal: Principal,
    invoiceId: string,
    body: Schema<'VoidInvoiceRequest'>,
    ip: string,
  ): Promise<InvoiceDetailDto> {
    const current = await this.visibleInvoice(principal, invoiceId);
    assertAllowed(principal, 'billing:manage', resourceOf(current));
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoiceId))
        .for('update');
      if (row!.status === 'void')
        throw Problem.conflict('invoice_void', 'La factura ya está anulada');
      if (toCents(row!.paidAmount) > 0) {
        throw Problem.conflict(
          'invoice_has_payments',
          'La factura tiene pagos registrados y no se puede anular',
        );
      }
      const [updated] = await tx
        .update(invoices)
        .set({
          status: 'void',
          voidReason: body.reason,
          version: sql`${invoices.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invoiceId))
        .returning();
      await tx
        .update(billingMilestones)
        .set({
          status: 'ready',
          invoiceId: null,
          version: sql`${billingMilestones.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(billingMilestones.invoiceId, invoiceId));
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'invoice.voided',
          entityType: 'invoice',
          entityId: invoiceId,
          before: { status: row!.status },
          after: { status: 'void', reason: body.reason },
          ip,
        },
        tx,
      );
      return this.invoiceDetail(updated!, true, tx);
    });
  }

  async recordPayment(
    principal: Principal,
    invoiceId: string,
    body: Schema<'RecordPaymentRequest'>,
    idempotencyKey: string | undefined,
    ip: string,
  ): Promise<{ status: number; body: InvoiceDetailDto }> {
    const requestHash = IdempotencyService.hash({ invoiceId, ...body });
    const previous = await this.idempotency.lookup<InvoiceDetailDto>(
      principal.id,
      idempotencyKey,
      requestHash,
    );
    if (previous) return previous;

    const current = await this.visibleInvoice(principal, invoiceId);
    assertAllowed(principal, 'payments:record', resourceOf(current));
    if (body.paidOn < current.issueDate) {
      throw Problem.badRequest('Fecha inválida', [
        { path: 'body.paidOn', message: 'El pago no puede ser anterior a la emisión' },
      ]);
    }
    const amount = toCents(body.amount);
    if (amount <= 0) {
      throw Problem.badRequest('Monto inválido', [
        { path: 'body.amount', message: 'Debe ser mayor que cero' },
      ]);
    }

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoiceId))
        .for('update');
      if (row!.status === 'void') throw Problem.conflict('invoice_void', 'La factura está anulada');
      const balance = toCents(row!.amount) - toCents(row!.paidAmount);
      if (balance <= 0) throw Problem.conflict('invoice_paid', 'La factura ya está pagada');
      if (amount > balance) {
        throw Problem.conflict(
          'payment_exceeds_balance',
          `El pago supera el saldo pendiente (${fromCents(balance)} ${row!.currency})`,
        );
      }
      const paid = toCents(row!.paidAmount) + amount;
      const fullyPaid = paid === toCents(row!.amount);
      const status = fullyPaid ? 'paid' : 'partially_paid';

      const [payment] = await tx
        .insert(payments)
        .values({
          id: newId(),
          invoiceId,
          amount: fromCents(amount),
          paidOn: body.paidOn,
          method: body.method,
          reference: body.reference ?? null,
          recordedBy: principal.id,
        })
        .returning();
      const [updated] = await tx
        .update(invoices)
        .set({
          paidAmount: fromCents(paid),
          status,
          version: sql`${invoices.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invoiceId))
        .returning();
      await tx
        .update(billingMilestones)
        .set({
          status,
          version: sql`${billingMilestones.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(billingMilestones.invoiceId, invoiceId));
      await this.outbox.emit(tx, 'payment.received', {
        invoiceId,
        paymentId: payment!.id,
        number: row!.number,
        projectId: row!.projectId,
        clientId: row!.clientId,
        amount: payment!.amount,
        currency: row!.currency,
        fullyPaid,
      });
      await this.audit.record(
        {
          actorId: principal.id,
          action: 'payment.recorded',
          entityType: 'invoice',
          entityId: invoiceId,
          after: {
            paymentId: payment!.id,
            amount: payment!.amount,
            paidOn: body.paidOn,
            method: body.method,
            reference: body.reference ?? null,
            status,
          },
          ip,
        },
        tx,
      );
      const detail = await this.invoiceDetail(updated!, true, tx);
      await this.idempotency.store(tx, principal.id, idempotencyKey, requestHash, 201, detail);
      return { status: 201, body: detail };
    });
  }

  private async visibleInvoice(principal: Principal, id: string): Promise<InvoiceRow> {
    const [row] = await this.db.select().from(invoices).where(eq(invoices.id, id));
    if (!row || !allows(principal, 'billing:read', resourceOf(row))) {
      throw Problem.notFound('La factura no existe');
    }
    return row;
  }

  private canSeeAmounts(principal: Principal, row: { projectId: string; clientId: string }) {
    return allows(principal, 'rates:read', resourceOf(row));
  }

  private async invoiceDetail(
    row: InvoiceRow,
    amounts: boolean,
    executor: Pick<Database, 'select'> = this.db,
  ): Promise<InvoiceDetailDto> {
    const paymentRows = await executor
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, row.id))
      .orderBy(asc(payments.paidOn), asc(payments.id));
    const milestoneRows = await executor
      .select({ id: billingMilestones.id })
      .from(billingMilestones)
      .where(eq(billingMilestones.invoiceId, row.id))
      .orderBy(asc(billingMilestones.dueDate));
    return {
      ...toInvoiceDto(
        row,
        milestoneRows.map((m) => m.id),
        amounts,
      ),
      payments: paymentRows.map((p) => toPaymentDto(p, amounts)),
    };
  }

  private async milestoneIdsOf(invoiceIds: string[]) {
    const map = new Map<string, string[]>();
    if (!invoiceIds.length) return map;
    const rows = await this.db
      .select({ id: billingMilestones.id, invoiceId: billingMilestones.invoiceId })
      .from(billingMilestones)
      .where(inArray(billingMilestones.invoiceId, invoiceIds))
      .orderBy(asc(billingMilestones.dueDate));
    for (const row of rows) {
      const list = map.get(row.invoiceId!) ?? [];
      list.push(row.id);
      map.set(row.invoiceId!, list);
    }
    return map;
  }

  // ---------------------------------------------------------------------------
  // Auxiliares
  // ---------------------------------------------------------------------------

  /** Moneda del proyecto: la de su contrato. Sin contrato no hay finanzas. */
  async currencyOf(project: ProjectRow): Promise<string> {
    const currency = await this.contractCurrency(project);
    if (!currency) {
      throw Problem.conflict(
        'project_without_contract',
        'El proyecto no tiene contrato; asócialo a uno para definir la moneda',
      );
    }
    return currency;
  }

  private async contractCurrency(project: ProjectRow): Promise<string | null> {
    if (!project.contractId) return null;
    const [row] = await this.db
      .select({ currency: contracts.currency })
      .from(contracts)
      .where(eq(contracts.id, project.contractId));
    return row?.currency ?? null;
  }
}

export function resourceOf(row: { id?: string; projectId?: string; clientId: string }) {
  return { projectId: row.projectId ?? row.id, clientId: row.clientId };
}

/** Facturas con saldo cuya fecha de vencimiento ya pasó. */
export function overdueInvoice(asOf = today()): SQL {
  return and(inArray(invoices.status, [...OPEN_INVOICE]), lt(invoices.dueDate, asOf))!;
}

function pickKeys<T extends object>(row: T, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, (row as Record<string, unknown>)[k]]));
}

export function toMilestoneDto(row: MilestoneRow, amounts: boolean): MilestoneDto {
  return {
    id: row.id,
    projectId: row.projectId,
    clientId: row.clientId,
    name: row.name,
    description: row.description,
    amount: amounts ? formatMoney(row.amount) : null,
    currency: row.currency,
    dueDate: row.dueDate,
    taskId: row.taskId,
    status: row.status,
    invoiceId: row.invoiceId,
    overdue: !['paid', 'cancelled'].includes(row.status) && row.dueDate < today(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toInvoiceDto(row: InvoiceRow, milestoneIds: string[], amounts: boolean): InvoiceDto {
  const balance = toCents(row.amount) - toCents(row.paidAmount);
  return {
    id: row.id,
    number: row.number,
    clientId: row.clientId,
    projectId: row.projectId,
    currency: row.currency,
    amount: amounts ? formatMoney(row.amount) : null,
    paidAmount: amounts ? formatMoney(row.paidAmount) : null,
    balance: amounts ? fromCents(row.status === 'void' ? 0 : balance) : null,
    status: row.status,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    overdue: (OPEN_INVOICE as readonly string[]).includes(row.status) && row.dueDate < today(),
    notes: row.notes,
    milestoneIds,
    voidReason: row.voidReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPaymentDto(row: PaymentRow, amounts: boolean): Schema<'Payment'> {
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    amount: amounts ? formatMoney(row.amount) : null,
    paidOn: row.paidOn,
    method: row.method,
    reference: row.reference,
    recordedBy: row.recordedBy,
    createdAt: row.createdAt.toISOString(),
  };
}
