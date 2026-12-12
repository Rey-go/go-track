import type { Schema } from '@go-track/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ClientIp, CurrentUser, type Principal, RequirePermission } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { DEFAULT_PAGE_SIZE } from '../common/pagination.js';
import { type TimeListQuery, TimeService } from './time.service.js';

@Controller('time-entries')
export class TimeController {
  constructor(@Inject(TimeService) private readonly time: TimeService) {}

  @Get()
  @Operation('listTimeEntries')
  list(
    @CurrentUser() user: Principal,
    @Query() query: Partial<TimeListQuery>,
  ): Promise<Schema<'TimeEntryPage'>> {
    return this.time.list(user, { ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }

  @Post()
  @Operation('createTimeEntry')
  @RequirePermission('time:log')
  create(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'CreateTimeEntryRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'TimeEntry'>> {
    return this.time.create(user, body, ip);
  }

  @Post('submit')
  @HttpCode(200)
  @Operation('submitTimeEntries')
  @RequirePermission('time:log')
  submit(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'SubmitTimeEntriesRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'TimeEntryBatchResult'>> {
    return this.time.submit(user, body, ip);
  }

  @Post('decide')
  @HttpCode(200)
  @Operation('decideTimeEntries')
  @RequirePermission('time:approve')
  decide(
    @CurrentUser() user: Principal,
    @Body() body: Schema<'DecideTimeEntriesRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'TimeEntryBatchResult'>> {
    return this.time.decide(user, body, ip);
  }

  @Patch(':timeEntryId')
  @Operation('updateTimeEntry')
  @RequirePermission('time:log')
  update(
    @CurrentUser() user: Principal,
    @Param('timeEntryId') id: string,
    @Body() body: Schema<'UpdateTimeEntryRequest'>,
    @ClientIp() ip: string,
  ): Promise<Schema<'TimeEntry'>> {
    return this.time.update(user, id, body, ip);
  }

  @Delete(':timeEntryId')
  @HttpCode(204)
  @Operation('deleteTimeEntry')
  @RequirePermission('time:log')
  async remove(
    @CurrentUser() user: Principal,
    @Param('timeEntryId') id: string,
    @ClientIp() ip: string,
  ): Promise<void> {
    await this.time.remove(user, id, ip);
  }
}
