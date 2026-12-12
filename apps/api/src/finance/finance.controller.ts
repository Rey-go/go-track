import type { Schema } from '@go-track/contracts';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ClientIp, CurrentUser, type Principal, RequirePermission } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { DEFAULT_PAGE_SIZE } from '../common/pagination.js';
import { FinanceService, type InvoiceListQuery } from './finance.service.js';
import { type HoursReportQuery, ReportsService } from './reports.service.js';

@Controller('projects/:projectId')
export class ProjectFinanceController {
  constructor(
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @Get('rates')
  @Operation('listProjectRates')
  @RequirePermission('rates:read')
  rates(
    @CurrentUser() user: Principal,
    @Param('projectId') projectId: string,
  ): Promise<Schema<'ProjectRateList'>> {
    return this.finance.rates(user, projectId);
  }

  @Put('rates')
  @Operation('setProjectRates')
  @RequirePermission('billing:manage')
  setRates(
    @CurrentUser() user: Principal,
    @Param('projectId') projectId: string,
    @Body() body: Schema<'SetProjectRatesRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'ProjectRateList'>> {
    return this.finance.setRates(user, projectId, body, ip);
  }

  @Get('billing-milestones')
  @Operation('listBillingMilestones')
  @RequirePermission('billing:read')
  milestones(
    @CurrentUser() user: Principal,
    @Param('projectId') projectId: string,
  ): Promise<Schema<'BillingMilestoneList'>> {
    return this.finance.milestones(user, projectId);
  }

  @Post('billing-milestones')
  @Operation('createBillingMilestone')
  @RequirePermission('billing:manage')
  createMilestone(
    @CurrentUser() user: Principal,
    @Param('projectId') projectId: string,
    @Body() body: Schema<'CreateBillingMilestoneRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'BillingMilestone'>> {
    return this.finance.createMilestone(user, projectId, body, ip);
  }

  @Get('financials')
  @Operation('getProjectFinancials')
  @RequirePermission('reports:profitability')
  financials(
    @CurrentUser() user: Principal,
    @Param('projectId') projectId: string,
  ): Promise<Schema<'ProjectFinancials'>> {
    return this.reports.financials(user, projectId);
  }
}

@Controller('users/:userId/costs')
export class UserCostsController {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  @Get()
  @Operation('listUserCosts')
  @RequirePermission('rates:read')
  costs(
    @CurrentUser() user: Principal,
    @Param('userId') userId: string,
  ): Promise<Schema<'UserCostList'>> {
    return this.finance.costs(user, userId);
  }

  @Put()
  @Operation('setUserCosts')
  @RequirePermission('billing:manage')
  setCosts(
    @CurrentUser() user: Principal,
    @Param('userId') userId: string,
    @Body() body: Schema<'SetUserCostsRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'UserCostList'>> {
    return this.finance.setCosts(user, userId, body, ip);
  }
}

@Controller('billing-milestones')
export class MilestonesController {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  @Patch(':milestoneId')
  @Operation('updateBillingMilestone')
  @RequirePermission('billing:manage')
  async update(
    @CurrentUser() user: Principal,
    @Param('milestoneId') id: string,
    @Body() body: Schema<'UpdateBillingMilestoneRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'BillingMilestone'>> {
    const { milestone, etag } = await this.finance.updateMilestone(user, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return milestone;
  }
}

@Controller('invoices')
export class InvoicesController {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  @Get()
  @Operation('listInvoices')
  @RequirePermission('billing:read')
  list(
    @CurrentUser() user: Principal,
    @Query() query: Partial<InvoiceListQuery>,
  ): Promise<Schema<'InvoicePage'>> {
    return this.finance.listInvoices(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('createInvoice')
  @RequirePermission('billing:manage')
  async create(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreateInvoiceRequest'>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'InvoiceDetail'>> {
    const result = await this.finance.createInvoice(user, body, idempotencyKey, ip);
    void reply.status(result.status).header('location', `/api/v1/invoices/${result.body.id}`);
    return result.body;
  }

  @Get(':invoiceId')
  @Operation('getInvoice')
  @RequirePermission('billing:read')
  get(
    @CurrentUser() user: Principal,
    @Param('invoiceId') id: string,
  ): Promise<Schema<'InvoiceDetail'>> {
    return this.finance.getInvoice(user, id);
  }

  @Post(':invoiceId/void')
  @HttpCode(200)
  @Operation('voidInvoice')
  @RequirePermission('billing:manage')
  void(
    @CurrentUser() user: Principal,
    @Param('invoiceId') id: string,
    @Body() body: Schema<'VoidInvoiceRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'InvoiceDetail'>> {
    return this.finance.voidInvoice(user, id, body, ip);
  }

  @Post(':invoiceId/payments')
  @Operation('recordPayment')
  @RequirePermission('payments:record')
  async pay(
    @CurrentUser() user: Principal,
    @Param('invoiceId') id: string,
    @Body() body: Schema<'RecordPaymentRequest'>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'InvoiceDetail'>> {
    const result = await this.finance.recordPayment(user, id, body, idempotencyKey, ip);
    void reply.status(result.status);
    return result.body;
  }
}

@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Get('hours')
  @Operation('getHoursReport')
  @RequirePermission('time:read-team')
  hours(
    @CurrentUser() user: Principal,
    @Query() query: HoursReportQuery,
  ): Promise<Schema<'HoursReport'>> {
    return this.reports.hours(user, query);
  }

  @Get('receivables')
  @Operation('getReceivablesReport')
  @RequirePermission('rates:read')
  receivables(
    @CurrentUser() user: Principal,
    @Query() query: { clientId?: string },
  ): Promise<Schema<'ReceivablesReport'>> {
    return this.reports.receivables(user, query);
  }
}
