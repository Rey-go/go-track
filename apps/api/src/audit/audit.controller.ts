import type { Schema } from '@go-track/contracts';
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { RequirePermission } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { DEFAULT_PAGE_SIZE } from '../common/pagination.js';
import { AuditService } from './audit.service.js';

@Controller('audit-log')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @Operation('listAuditLog')
  @RequirePermission('audit:read')
  list(
    @Query()
    query: {
      limit?: number;
      cursor?: string;
      actorId?: string;
      entityType?: string;
      entityId?: string;
    },
  ): Promise<Schema<'AuditPage'>> {
    return this.audit.list({ ...query, limit: query.limit ?? DEFAULT_PAGE_SIZE });
  }
}
