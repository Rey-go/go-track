import { auditLog, type Database, newId } from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt, type SQL } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { DB } from '../database/database.module.js';

export interface AuditEvent {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
}

export interface AuditQuery {
  limit: number;
  cursor?: string;
  actorId?: string;
  entityType?: string;
  entityId?: string;
}

/** Acepta la base de datos o una transacción en curso. */
type Executor = Pick<Database, 'insert'>;

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async record(event: AuditEvent, tx: Executor = this.db): Promise<void> {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId: event.actorId,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      before: event.before ?? null,
      after: event.after ?? null,
      ip: event.ip ?? null,
    });
  }

  async list(query: AuditQuery) {
    const filters: SQL[] = [];
    if (query.actorId) filters.push(eq(auditLog.actorId, query.actorId));
    if (query.entityType) filters.push(eq(auditLog.entityType, query.entityType));
    if (query.entityId) filters.push(eq(auditLog.entityId, query.entityId));
    const after = decodeCursor(query.cursor);
    if (after) filters.push(lt(auditLog.id, after));

    const rows = await this.db
      .select()
      .from(auditLog)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(auditLog.id))
      .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    return {
      data: page.map((row) => ({
        id: row.id,
        actorId: row.actorId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        before: row.before,
        after: row.after,
        ip: row.ip,
        occurredAt: row.occurredAt.toISOString(),
      })),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
    };
  }
}
