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
import { ProjectsService } from './projects.service.js';

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get()
  @Operation('listProjects')
  @RequirePermission('projects:read')
  list(
    @CurrentUser() user: Principal,
    @Query()
    query: {
      limit?: number;
      cursor?: string;
      clientId?: string;
      status?: Schema<'ProjectStatus'>;
      q?: string;
    },
  ): Promise<Schema<'ProjectPage'>> {
    return this.projects.list(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('createProject')
  @RequirePermission('projects:create')
  async create(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreateProjectRequest'>,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Project'>> {
    void reply.status(201);
    return this.projects.create(user, body, ip);
  }

  @Get(':projectId')
  @Operation('getProject')
  @RequirePermission('projects:read')
  async get(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Project'>> {
    const { project, etag } = await this.projects.get(user, id);
    void reply.header('etag', etag);
    return project;
  }

  @Patch(':projectId')
  @Operation('updateProject')
  @RequirePermission('projects:manage')
  async update(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Body() body: Schema<'UpdateProjectRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Project'>> {
    const { project, etag } = await this.projects.update(user, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return project;
  }

  @Get(':projectId/members')
  @Operation('listProjectMembers')
  @RequirePermission('projects:read')
  members(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
  ): Promise<Schema<'MemberList'>> {
    return this.projects.members(user, id);
  }

  @Put(':projectId/members')
  @Operation('setProjectMembers')
  @RequirePermission('projects:manage')
  setMembers(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Body() body: Schema<'SetMembersRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'MemberList'>> {
    return this.projects.setMembers(user, id, body.members, ip);
  }
}
