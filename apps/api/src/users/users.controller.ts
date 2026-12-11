import type { RoleKey } from '@go-track/auth';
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
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  @Operation('listUsers')
  @RequirePermission('users:read')
  list(
    @Query()
    query: {
      limit?: number;
      cursor?: string;
      status?: Schema<'UserStatus'>;
      role?: RoleKey;
      q?: string;
    },
  ): Promise<Schema<'UserPage'>> {
    return this.users.list({ ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('inviteUser')
  @RequirePermission('users:manage')
  async invite(
    @CurrentUser() actor: Principal,
    @Body() body: Schema<'InviteUserRequest'>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'User'>> {
    const result = await this.users.invite(actor, body, idempotencyKey, ip);
    void reply.status(result.status).header('location', `/api/v1/users/${result.body.id}`);
    return result.body;
  }

  @Get(':userId')
  @Operation('getUser')
  @RequirePermission('users:read')
  async get(
    @Param('userId') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'User'>> {
    const { user, etag } = await this.users.get(id);
    void reply.header('etag', etag);
    return user;
  }

  @Patch(':userId')
  @Operation('updateUser')
  @RequirePermission('users:manage')
  async update(
    @CurrentUser() actor: Principal,
    @Param('userId') id: string,
    @Body() body: Schema<'UpdateUserRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'User'>> {
    const { user, etag } = await this.users.update(actor, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return user;
  }

  @Put(':userId/roles')
  @Operation('setUserRoles')
  @RequirePermission('roles:assign')
  async setRoles(
    @CurrentUser() actor: Principal,
    @Param('userId') id: string,
    @Body() body: Schema<'SetUserRolesRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'User'>> {
    const { user, etag } = await this.users.setRoles(actor, id, body.roles, ifMatch, ip);
    void reply.header('etag', etag);
    return user;
  }
}
