import { type Database, slaClocks, tickets } from '@go-track/db';
import { alertLevelFor, type Calendar, clockProgress } from '@go-track/sla';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { ClientsService } from '../clients/clients.service.js';
import { OutboxService } from '../common/outbox.service.js';
import { DB } from '../database/database.module.js';
import { clockFromRow, ticketCode } from '../tickets/tickets.service.js';

const OPEN = ['new', 'assigned', 'in_progress', 'waiting_customer'] as const;
/** Desde este umbral se avisa (el 50 % solo se registra). */
const NOTIFY_FROM = 75;

/**
 * Revisa los relojes de SLA en curso: cuando uno cruza 75 %, 90 % o 100 % del plazo, emite un
 * evento `sla.alert` (una sola vez por umbral). Corre en el worker cada minuto.
 */
@Injectable()
export class SlaWatcher {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(ClientsService) private readonly clients: ClientsService,
  ) {}

  /** Devuelve cuántas alertas emitió. */
  async scan(now = new Date()): Promise<number> {
    const rows = await this.db
      .select({ clock: slaClocks, ticket: tickets })
      .from(slaClocks)
      .innerJoin(tickets, eq(tickets.id, slaClocks.ticketId))
      .where(
        and(
          isNull(slaClocks.completedAt),
          isNotNull(slaClocks.runningSince),
          lt(slaClocks.alertLevel, 100),
          inArray(tickets.status, [...OPEN]),
        ),
      );
    const calendars = new Map<string, Calendar>();
    let emitted = 0;
    for (const { clock, ticket } of rows) {
      let calendar = calendars.get(ticket.clientId);
      if (!calendar) {
        calendar = await this.clients.calendar(ticket.clientId);
        calendars.set(ticket.clientId, calendar);
      }
      const level = alertLevelFor(clockProgress(clockFromRow(clock), now, calendar));
      if (level <= clock.alertLevel) continue;

      const sent = await this.db.transaction(async (tx) => {
        // Solo un worker gana la actualización del umbral, y solo ese emite el aviso.
        const updated = await tx
          .update(slaClocks)
          .set({ alertLevel: level, ...(level >= 100 ? { breached: true } : {}) })
          .where(
            and(
              eq(slaClocks.ticketId, clock.ticketId),
              eq(slaClocks.metric, clock.metric),
              lt(slaClocks.alertLevel, level),
            ),
          )
          .returning({ ticketId: slaClocks.ticketId });
        if (!updated.length || level < NOTIFY_FROM) return false;
        await this.outbox.emit(tx, 'sla.alert', {
          ticketId: ticket.id,
          code: ticketCode(ticket),
          title: ticket.title,
          priority: ticket.priority,
          status: ticket.status,
          projectId: ticket.projectId,
          clientId: ticket.clientId,
          requesterId: ticket.requesterId,
          assigneeId: ticket.assigneeId,
          metric: clock.metric,
          level,
          dueAt: clock.dueAt?.toISOString() ?? null,
        });
        return true;
      });
      if (sent) emitted++;
    }
    return emitted;
  }
}
