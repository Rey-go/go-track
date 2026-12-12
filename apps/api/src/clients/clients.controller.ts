import type { Schema } from '@go-track/contracts';
import {
  Body,
  Controller,
  Get,
  Headers,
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
import { ClientsService } from './clients.service.js';
import { ContractsService } from './contracts.service.js';

@Controller('clients')
export class ClientsController {
  constructor(
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
  ) {}

  @Get()
  @Operation('listClients')
  @RequirePermission('clients:read')
  list(
    @CurrentUser() user: Principal,
    @Query() query: { limit?: number; cursor?: string; status?: 'active' | 'inactive'; q?: string },
  ): Promise<Schema<'ClientPage'>> {
    return this.clients.list(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('createClient')
  @RequirePermission('clients:manage')
  async create(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreateClientRequest'>,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Client'>> {
    void reply.status(201);
    return this.clients.create(user, body, ip);
  }

  @Get(':clientId')
  @Operation('getClient')
  @RequirePermission('clients:read')
  async get(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Client'>> {
    const { client, etag } = await this.clients.get(user, id);
    void reply.header('etag', etag);
    return client;
  }

  @Patch(':clientId')
  @Operation('updateClient')
  @RequirePermission('clients:manage')
  async update(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
    @Body() body: Schema<'UpdateClientRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Client'>> {
    const { client, etag } = await this.clients.update(user, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return client;
  }

  @Put(':clientId/managers')
  @Operation('setClientManagers')
  @RequirePermission('clients:manage')
  setManagers(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
    @Body() body: Schema<'SetClientManagersRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Client'>> {
    return this.clients.setManagers(user, id, body.userIds, ip);
  }

  @Get(':clientId/holidays')
  @Operation('listClientHolidays')
  @RequirePermission('clients:read')
  holidays(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
  ): Promise<Schema<'HolidayList'>> {
    return this.clients.holidays(user, id);
  }

  @Put(':clientId/holidays')
  @Operation('setClientHolidays')
  @RequirePermission('clients:manage')
  setHolidays(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
    @Body() body: Schema<'SetHolidaysRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'HolidayList'>> {
    return this.clients.setHolidays(user, id, body.holidays, ip);
  }

  @Get(':clientId/contracts')
  @Operation('listContracts')
  @RequirePermission('clients:read')
  listContracts(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
  ): Promise<Schema<'ContractList'>> {
    return this.contracts.list(user, id);
  }

  @Post(':clientId/contracts')
  @Operation('createContract')
  @RequirePermission('clients:manage')
  async createContract(
    @CurrentUser() user: Principal,
    @Param('clientId') id: string,
    @Body() body: Schema<'CreateContractRequest'>,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Contract'>> {
    void reply.status(201);
    return this.contracts.create(user, id, body, ip);
  }
}

@Controller('contracts')
export class ContractsController {
  constructor(@Inject(ContractsService) private readonly contracts: ContractsService) {}

  @Get(':contractId')
  @Operation('getContract')
  @RequirePermission('clients:read')
  get(
    @CurrentUser() user: Principal,
    @Param('contractId') id: string,
  ): Promise<Schema<'Contract'>> {
    return this.contracts.get(user, id);
  }

  @Patch(':contractId')
  @Operation('updateContract')
  @RequirePermission('clients:manage')
  update(
    @CurrentUser() user: Principal,
    @Param('contractId') id: string,
    @Body() body: Schema<'UpdateContractRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Contract'>> {
    return this.contracts.update(user, id, body, ip);
  }

  @Get(':contractId/sla-policies')
  @Operation('listSlaPolicies')
  @RequirePermission('sla:read')
  policies(
    @CurrentUser() user: Principal,
    @Param('contractId') id: string,
  ): Promise<Schema<'SlaPolicyList'>> {
    return this.contracts.slaPolicies(user, id);
  }

  @Put(':contractId/sla-policies')
  @Operation('setSlaPolicies')
  @RequirePermission('sla:manage')
  setPolicies(
    @CurrentUser() user: Principal,
    @Param('contractId') id: string,
    @Body() body: Schema<'SetSlaPoliciesRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'SlaPolicyList'>> {
    return this.contracts.setSlaPolicies(user, id, body.policies, ip);
  }
}
