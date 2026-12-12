import { type Database, notificationDeliveries, notifications, users } from '@go-track/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DB } from '../database/database.module.js';
import {
  CHANNEL_ADAPTERS,
  type ChannelAdapter,
  PermanentChannelError,
} from './channels/channel.js';

const MAX_ATTEMPTS = 6;
/** Mientras un worker envía, nadie más toma el envío durante este tiempo. */
const LEASE_MINUTES = 5;

/** Envía las notificaciones pendientes por cada canal externo, con reintentos. */
@Injectable()
export class DeliveryDispatcher {
  private readonly logger = new Logger(DeliveryDispatcher.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CHANNEL_ADAPTERS) private readonly adapters: ChannelAdapter[],
  ) {}

  /** Envía hasta `limit` entregas pendientes cuya hora llegó. Devuelve cuántas tomó. */
  async dispatch(limit = 50, now = new Date()): Promise<number> {
    const claimed = await this.db.execute<{ id: string }>(sql`
      update notification_deliveries
      set attempts = attempts + 1,
          not_before = ${now}::timestamptz + make_interval(mins => ${LEASE_MINUTES})
      where id in (
        select id from notification_deliveries
        where status = 'pending' and not_before <= ${now}::timestamptz
        order by not_before
        limit ${limit}
        for update skip locked
      )
      returning id
    `);
    for (const { id } of claimed.rows) await this.sendOne(id, now);
    return claimed.rows.length;
  }

  private async sendOne(id: string, now: Date) {
    const [row] = await this.db
      .select({ delivery: notificationDeliveries, notification: notifications, user: users })
      .from(notificationDeliveries)
      .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
      .innerJoin(users, eq(users.id, notifications.userId))
      .where(eq(notificationDeliveries.id, id));
    if (!row) return;
    const { delivery, notification, user } = row;

    const adapter = this.adapters.find((a) => a.channel === delivery.channel && a.enabled);
    if (!adapter || user.status !== 'active') {
      await this.finish(id, 'skipped', null);
      return;
    }
    const base = this.config.APP_URL.replace(/\/$/, '');
    try {
      const result = await adapter.send({
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          entraOid: user.entraOid,
        },
        notification,
        url: `${base}${notification.link ?? '/'}`,
      });
      await this.finish(id, result, null);
    } catch (error) {
      const message = (error as Error).message?.slice(0, 1000) ?? String(error);
      const permanent = error instanceof PermanentChannelError;
      if (permanent || delivery.attempts >= MAX_ATTEMPTS) {
        this.logger.warn(`Envío ${delivery.channel} ${id} falló: ${message}`);
        await this.finish(id, 'failed', message);
      } else {
        // Espera creciente: 1, 2, 4, 8, 16 minutos.
        const retryAt = new Date(now.getTime() + 2 ** (delivery.attempts - 1) * 60_000);
        await this.db
          .update(notificationDeliveries)
          .set({ notBefore: retryAt, lastError: message })
          .where(eq(notificationDeliveries.id, id));
      }
    }
  }

  private async finish(id: string, status: 'sent' | 'skipped' | 'failed', error: string | null) {
    await this.db
      .update(notificationDeliveries)
      .set({ status, lastError: error, sentAt: status === 'sent' ? new Date() : null })
      .where(eq(notificationDeliveries.id, id));
  }
}
