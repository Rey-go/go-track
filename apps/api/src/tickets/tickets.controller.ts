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
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ClientIp, CurrentUser, type Principal, RequirePermission } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { DEFAULT_PAGE_SIZE } from '../common/pagination.js';
import { type TicketListQuery, TicketsService } from './tickets.service.js';

@Controller('tickets')
export class TicketsController {
  constructor(@Inject(TicketsService) private readonly tickets: TicketsService) {}

  @Get()
  @Operation('listTickets')
  @RequirePermission('tickets:read')
  list(
    @CurrentUser() user: Principal,
    @Query() query: Partial<TicketListQuery>,
  ): Promise<Schema<'TicketPage'>> {
    return this.tickets.list(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('createTicket')
  @RequirePermission('tickets:create')
  async create(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreateTicketRequest'>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Ticket'>> {
    const result = await this.tickets.create(user, body, idempotencyKey, ip);
    void reply.status(result.status).header('location', `/api/v1/tickets/${result.body.id}`);
    return result.body;
  }

  @Get(':ticketId')
  @Operation('getTicket')
  @RequirePermission('tickets:read')
  async get(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Ticket'>> {
    const { ticket, etag } = await this.tickets.get(user, id);
    void reply.header('etag', etag);
    return ticket;
  }

  @Patch(':ticketId')
  @Operation('updateTicket')
  @RequirePermission('tickets:work')
  async update(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
    @Body() body: Schema<'UpdateTicketRequest'>,
    @Headers('if-match') ifMatch: string | undefined,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Ticket'>> {
    const { ticket, etag } = await this.tickets.update(user, id, body, ifMatch, ip);
    void reply.header('etag', etag);
    return ticket;
  }

  @Post(':ticketId/assign')
  @HttpCode(200)
  @Operation('assignTicket')
  @RequirePermission('tickets:assign')
  assign(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
    @Body() body: Schema<'AssignTicketRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Ticket'>> {
    return this.tickets.assign(user, id, body.assigneeId, ip);
  }

  @Post(':ticketId/transition')
  @HttpCode(200)
  @Operation('transitionTicket')
  @RequirePermission('tickets:work')
  transition(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
    @Body() body: Schema<'TransitionTicketRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'Ticket'>> {
    return this.tickets.transition(user, id, body.to, body.comment, ip);
  }

  @Get(':ticketId/comments')
  @Operation('listTicketComments')
  @RequirePermission('tickets:read')
  comments(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
  ): Promise<Schema<'CommentList'>> {
    return this.tickets.comments(user, id);
  }

  @Post(':ticketId/comments')
  @Operation('createTicketComment')
  @RequirePermission('tickets:work')
  async comment(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
    @Body() body: Schema<'CreateCommentRequest'>,
    @ClientIp() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Schema<'Comment'>> {
    void reply.status(201);
    return this.tickets.addComment(user, id, body, ip);
  }

  @Get(':ticketId/history')
  @Operation('getTicketHistory')
  @RequirePermission('tickets:read-internal')
  history(
    @CurrentUser() user: Principal,
    @Param('ticketId') id: string,
  ): Promise<Schema<'AuditPage'>> {
    return this.tickets.history(user, id);
  }
}
