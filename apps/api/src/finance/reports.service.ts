import type { Schema } from '@go-track/contracts';
import {
  billingMilestones,
  clients,
  contracts,
  type Database,
  invoices,
  projects,
  timeEntries,
  users,
} from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import type { Principal } from '../auth/principal.js';
import { assertAllowed, scopeCondition } from '../auth/scope.js';
import { formatMoney, fromCents, toCents, today } from '../common/money.js';
import { Problem } from '../common/problem.js';
import { DB } from '../database/database.module.js';
import { ProjectsService } from '../projects/projects.service.js';
import { FinanceService, resourceOf } from './finance.service.js';

export interface HoursReportQuery {
  from?: string;
  to?: string;
  groupBy?: 'project' | 'user' | 'client';
  projectId?: string;
  clientId?: string;
}

const OPEN = ['issued', 'partially_paid'] as const;

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(FinanceService) private readonly finance: FinanceService,
  ) {}

  /**
   * Rentabilidad del proyecto. La valorización se hace en SQL (numeric) para no perder
   * precisión: cada registro aprobado toma la tarifa y el costo vigentes a su fecha.
   */
  async financials(principal: Principal, projectId: string): Promise<Schema<'ProjectFinancials'>> {
    const project = await this.projects.visible(principal, projectId);
    assertAllowed(principal, 'reports:profitability', resourceOf(project));
    const currency = await this.finance.currencyOf(project);
    const [contract] = await this.db
      .select({ type: contracts.type })
      .from(contracts)
      .where(eq(contracts.id, project.contractId!));

    const hours = await this.db.execute<{
      approved: number;
      billable: number;
      unrated: number;
      uncosted: number;
      revenue: string;
      cost: string;
    }>(sql`
      select
        coalesce(sum(te.minutes), 0)::int as approved,
        coalesce(sum(te.minutes) filter (where te.billable), 0)::int as billable,
        coalesce(sum(te.minutes) filter (where te.billable and r.rate is null), 0)::int as unrated,
        coalesce(sum(te.minutes) filter (where c.cost is null), 0)::int as uncosted,
        coalesce(sum(round(te.minutes * r.rate / 60.0, 2)) filter (where te.billable), 0)::text as revenue,
        coalesce(sum(round(te.minutes * c.cost / 60.0, 2)), 0)::text as cost
      from time_entries te
      left join lateral (
        select pr.hourly_rate as rate
        from project_rates pr
        where pr.project_id = te.project_id
          and (pr.user_id = te.user_id or pr.user_id is null)
          and pr.valid_from <= te.date
        order by (pr.user_id is null), pr.valid_from desc
        limit 1
      ) r on true
      left join lateral (
        select uc.hourly_cost as cost
        from user_costs uc
        where uc.user_id = te.user_id and uc.currency = ${currency} and uc.valid_from <= te.date
        order by uc.valid_from desc
        limit 1
      ) c on true
      where te.project_id = ${projectId} and te.status = 'approved'
    `);
    const h = hours.rows[0]!;

    const [milestones] = await this.db
      .select({
        total: sql<string>`coalesce(sum(${billingMilestones.amount}) filter (where ${billingMilestones.status} <> 'cancelled'), 0)::text`,
      })
      .from(billingMilestones)
      .where(eq(billingMilestones.projectId, projectId));

    const [billing] = await this.db
      .select({
        invoiced: sql<string>`coalesce(sum(${invoices.amount}), 0)::text`,
        collected: sql<string>`coalesce(sum(${invoices.paidAmount}), 0)::text`,
        overdue: sql<string>`coalesce(sum(${invoices.amount} - ${invoices.paidAmount}) filter (where ${invoices.status} in ${OPEN} and ${invoices.dueDate} < ${today()}), 0)::text`,
      })
      .from(invoices)
      .where(and(eq(invoices.projectId, projectId), ne(invoices.status, 'void')));

    const basis = contract!.type === 'fixed_price' ? 'milestones' : 'hours';
    const revenue = toCents(basis === 'milestones' ? milestones!.total : h.revenue);
    const cost = toCents(h.cost);
    const invoiced = toCents(billing!.invoiced);
    const collected = toCents(billing!.collected);
    return {
      projectId,
      currency,
      contractType: contract!.type,
      revenueBasis: basis,
      revenue: fromCents(revenue),
      cost: fromCents(cost),
      margin: fromCents(revenue - cost),
      marginPct: revenue > 0 ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : null,
      milestonesTotal: formatMoney(milestones!.total),
      invoiced: fromCents(invoiced),
      collected: fromCents(collected),
      outstanding: fromCents(invoiced - collected),
      overdue: formatMoney(billing!.overdue),
      hours: {
        approvedMinutes: h.approved,
        billableMinutes: h.billable,
        unratedMinutes: h.unrated,
        uncostedMinutes: h.uncosted,
      },
    };
  }

  async hours(principal: Principal, query: HoursReportQuery): Promise<Schema<'HoursReport'>> {
    const { from, to } = query;
    if (!from || !to || to < from) {
      throw Problem.badRequest('Rango de fechas inválido', [
        { path: 'query.to', message: 'Indica from y to, con to igual o posterior a from' },
      ]);
    }
    const groupBy = query.groupBy ?? 'project';
    const filters: SQL[] = [
      gte(timeEntries.date, from),
      lte(timeEntries.date, to),
      ne(timeEntries.status, 'rejected'),
    ];
    const scope = scopeCondition(principal, 'time:read-team', {
      clientId: timeEntries.clientId,
      projectId: timeEntries.projectId,
    });
    if (scope) filters.push(scope);
    if (query.projectId) filters.push(eq(timeEntries.projectId, query.projectId));
    if (query.clientId) filters.push(eq(timeEntries.clientId, query.clientId));

    const key =
      groupBy === 'user'
        ? timeEntries.userId
        : groupBy === 'client'
          ? timeEntries.clientId
          : timeEntries.projectId;
    const totals = {
      totalMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int`,
      billableMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.billable}), 0)::int`,
      approvedMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.status} = 'approved'), 0)::int`,
      submittedMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.status} = 'submitted'), 0)::int`,
      draftMinutes: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${timeEntries.status} = 'draft'), 0)::int`,
    };
    const grouped = await this.db
      .select({ key, ...totals })
      .from(timeEntries)
      .where(and(...filters))
      .groupBy(key);
    const labels = await this.labels(
      groupBy,
      grouped.map((g) => g.key),
    );
    const rows = grouped
      .map((g) => ({ ...g, label: labels.get(g.key) ?? g.key }))
      .sort((a, b) => b.totalMinutes - a.totalMinutes || a.label.localeCompare(b.label));

    const sum = (field: keyof typeof totals) => rows.reduce((acc, r) => acc + r[field], 0);
    return {
      from,
      to,
      groupBy,
      rows,
      totals: {
        totalMinutes: sum('totalMinutes'),
        billableMinutes: sum('billableMinutes'),
        approvedMinutes: sum('approvedMinutes'),
        submittedMinutes: sum('submittedMinutes'),
        draftMinutes: sum('draftMinutes'),
      },
    };
  }

  /** Cartera: saldo pendiente por cliente y moneda, con antigüedad desde el vencimiento. */
  async receivables(
    principal: Principal,
    query: { clientId?: string },
  ): Promise<Schema<'ReceivablesReport'>> {
    const asOf = today();
    const filters: SQL[] = [ne(invoices.status, 'void')];
    for (const permission of ['billing:read', 'rates:read'] as const) {
      const scope = scopeCondition(principal, permission, {
        clientId: invoices.clientId,
        projectId: invoices.projectId,
      });
      if (scope) filters.push(scope);
    }
    if (query.clientId) filters.push(eq(invoices.clientId, query.clientId));

    const balance = sql`(${invoices.amount} - ${invoices.paidAmount})`;
    const late = sql`(${asOf}::date - ${invoices.dueDate}::date)`;
    const bucket = (condition: SQL) =>
      sql<string>`coalesce(sum(${balance}) filter (where ${condition}), 0)::text`;
    const rows = await this.db
      .select({
        clientId: invoices.clientId,
        clientName: clients.name,
        currency: invoices.currency,
        invoiced: sql<string>`coalesce(sum(${invoices.amount}), 0)::text`,
        collected: sql<string>`coalesce(sum(${invoices.paidAmount}), 0)::text`,
        current: bucket(sql`${late} <= 0`),
        days1to30: bucket(sql`${late} between 1 and 30`),
        days31to60: bucket(sql`${late} between 31 and 60`),
        days61to90: bucket(sql`${late} between 61 and 90`),
        over90: bucket(sql`${late} > 90`),
      })
      .from(invoices)
      .innerJoin(clients, eq(clients.id, invoices.clientId))
      .where(and(...filters))
      .groupBy(invoices.clientId, clients.name, invoices.currency)
      .orderBy(asc(clients.name), asc(invoices.currency));

    return {
      asOf,
      rows: rows.map((r) => ({
        clientId: r.clientId,
        clientName: r.clientName,
        currency: r.currency,
        invoiced: formatMoney(r.invoiced),
        collected: formatMoney(r.collected),
        outstanding: fromCents(toCents(r.invoiced) - toCents(r.collected)),
        aging: {
          current: formatMoney(r.current),
          days1to30: formatMoney(r.days1to30),
          days31to60: formatMoney(r.days31to60),
          days61to90: formatMoney(r.days61to90),
          over90: formatMoney(r.over90),
        },
      })),
    };
  }

  private async labels(groupBy: 'project' | 'user' | 'client', ids: string[]) {
    const map = new Map<string, string>();
    if (!ids.length) return map;
    if (groupBy === 'user') {
      const rows = await this.db
        .select({ id: users.id, label: users.displayName })
        .from(users)
        .where(inArray(users.id, ids));
      rows.forEach((r) => map.set(r.id, r.label));
    } else if (groupBy === 'client') {
      const rows = await this.db
        .select({ id: clients.id, label: clients.name })
        .from(clients)
        .where(inArray(clients.id, ids));
      rows.forEach((r) => map.set(r.id, r.label));
    } else {
      const rows = await this.db
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects)
        .where(inArray(projects.id, ids));
      rows.forEach((r) => map.set(r.id, `${r.code} · ${r.name}`));
    }
    return map;
  }
}
