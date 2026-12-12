import type { Schema } from '@go-track/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ClientIp, CurrentUser, type Principal, RequirePermission } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { WorkService } from './work.service.js';

@Controller()
export class WorkController {
  constructor(@Inject(WorkService) private readonly work: WorkService) {}

  @Get('projects/:projectId/phases')
  @Operation('listPhases')
  @RequirePermission('projects:read')
  phases(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
  ): Promise<Schema<'PhaseList'>> {
    return this.work.phases(user, id);
  }

  @Post('projects/:projectId/phases')
  @Operation('createPhase')
  @RequirePermission('projects:manage')
  createPhase(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Body() body: Schema<'CreatePhaseRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Phase'>> {
    return this.work.createPhase(user, id, body, ip);
  }

  @Patch('phases/:phaseId')
  @Operation('updatePhase')
  @RequirePermission('projects:manage')
  updatePhase(
    @CurrentUser() user: Principal,
    @Param('phaseId') id: string,
    @Body() body: Schema<'UpdatePhaseRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Phase'>> {
    return this.work.updatePhase(user, id, body, ip);
  }

  @Delete('phases/:phaseId')
  @HttpCode(204)
  @Operation('deletePhase')
  @RequirePermission('projects:manage')
  async deletePhase(
    @CurrentUser() user: Principal,
    @Param('phaseId') id: string,
    @ClientIp() ip: string,
  ): Promise<void> {
    await this.work.deletePhase(user, id, ip);
  }

  @Get('projects/:projectId/tasks')
  @Operation('listTasks')
  @RequirePermission('projects:read')
  tasks(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Query()
    query: {
      phaseId?: string;
      assigneeId?: string;
      status?: Schema<'TaskStatus'>;
      deliverable?: boolean;
    },
  ): Promise<Schema<'TaskList'>> {
    return this.work.tasks(user, id, query);
  }

  @Post('projects/:projectId/tasks')
  @Operation('createTask')
  @RequirePermission('projects:manage')
  createTask(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
    @Body() body: Schema<'CreateTaskRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Task'>> {
    return this.work.createTask(user, id, body, ip);
  }

  @Get('tasks/:taskId')
  @Operation('getTask')
  @RequirePermission('projects:read')
  async getTask(
    @CurrentUser() user: Principal,
    @Param('taskId') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Task'>> {
    const { task, etag } = await this.work.getTask(user, id);
    void reply.header('etag', etag);
    return task;
  }

  @Patch('tasks/:taskId')
  @Operation('updateTask')
  @RequirePermission('projects:manage')
  async updateTask(
    @CurrentUser() user: Principal,
    @Param('taskId') id: string,
    @Body() body: Schema<'UpdateTaskRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Task'>> {
    const { task, etag } = await this.work.updateTask(user, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return task;
  }

  @Get('projects/:projectId/summary')
  @Operation('getProjectSummary')
  @RequirePermission('projects:read')
  summary(
    @CurrentUser() user: Principal,
    @Param('projectId') id: string,
  ): Promise<Schema<'ProjectSummary'>> {
    return this.work.summary(user, id);
  }
}
