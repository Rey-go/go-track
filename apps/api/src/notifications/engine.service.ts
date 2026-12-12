import {
  type Database,
  newId,
  notificationDeliveries,
  notifications,
  notificationSettings,
  outbox,
  type NotificationRow,
} from '@go-track/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DB } from '../database/database.module.js';
import { CHANNEL_ADAPTERS, type ChannelAdapter, type ChannelName } from './channels/channel.js';
import { channelsFor, DEFAULT_TIMEZONE, quietUntil } from './preferences.js';
import { type Draft, NotificationRules } from './rules.js';

const MAX_EVENT_ATTEMPTS = 5;

/**
 * Procesa el outbox: por cada evento redacta las notificaciones según las reglas, crea la
 * notificación en la app y programa los envíos por los canales que cada persona eligió.
 * Varios workers pueden correr a la vez: cada uno toma eventos distintos (SKIP LOCKED).
 */
@Injectable()
export class NotificationEngine {
  private readonly logger = new Logger(NotificationEngine.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CHANNEL_ADAPTERS) private readonly adapters: ChannelAdapter[],
  ) {}

  /** Procesa hasta `limit` eventos pendientes. Devuelve cuántos procesó. */
  async processOutbox(limit = 50, now = new Date()): Promise<number> {
    return this.db.transaction(async (tx) => {
      const events = await tx
        .select()
        .from(outbox)
        .where(and(isNull(outbox.processedAt), lt(outbox.attempts, MAX_EVENT_ATTEMPTS)))
        .orderBy(asc(outbox.id))
        .limit(limit)
        .for('update', { skipLocked: true });

      for (const event of events) {
        try {
          await tx.transaction(async (sp) => {
            const drafts = await new NotificationRules(sp).draftsFor(event);
            await this.deliver(sp, event.id, event.type, drafts, now);
            await sp
              .update(outbox)
              .set({ processedAt: now, attempts: sql`${outbox.attempts} + 1`, lastError: null })
              .where(sql`${outbox.id} = ${event.id}`);
          });
        } catch (error) {
          this.logger.warn(`Evento ${event.type} ${event.id}: ${(error as Error).message}`);
          await tx
            .update(outbox)
            .set({ attempts: sql`${outbox.attempts} + 1`, lastError: (error as Error).message })
            .where(sql`${outbox.id} = ${event.id}`);
        }
      }
      return events.length;
    });
  }

  private async deliver(
    tx: Pick<Database, 'select' | 'insert'>,
    eventId: string,
    type: string,
    drafts: Draft[],
    now: Date,
  ) {
    const userIds = drafts.flatMap((d) => d.userIds);
    if (!userIds.length) return;
    const settings = new Map(
      (
        await tx
          .select()
          .from(notificationSettings)
          .where(inArray(notificationSettings.userId, userIds))
      ).map((s) => [s.userId, s]),
    );
    const enabled = new Set(this.adapters.filter((a) => a.enabled).map((a) => a.channel));

    for (const draft of drafts) {
      const rows: NotificationRow[] = await tx
        .insert(notifications)
        .values(
          draft.userIds.map((userId) => ({
            id: newId(),
            userId,
            type,
            category: draft.category,
            priority: draft.priority,
            title: draft.title,
            body: draft.body,
            link: draft.link,
            entityType: draft.entityType,
            entityId: draft.entityId,
            eventId,
          })),
        )
        .onConflictDoNothing({ target: [notifications.eventId, notifications.userId] })
        .returning();

      const deliveries = rows.flatMap((n) => {
        const s = settings.get(n.userId);
        const channels = channelsFor(s?.channels)[draft.category];
        const notBefore =
          (draft.priority !== 'critical' &&
            quietUntil(
              now,
              s?.timezone ?? DEFAULT_TIMEZONE,
              s?.quietStart ?? null,
              s?.quietEnd ?? null,
            )) ||
          now;
        return (Object.keys(channels) as ChannelName[])
          .filter((c) => channels[c] && enabled.has(c))
          .map((channel) => ({ id: newId(), notificationId: n.id, channel, notBefore }));
      });
      if (deliveries.length) await tx.insert(notificationDeliveries).values(deliveries);
    }
  }
}
