import type { Schema } from '@go-track/contracts';
import {
  type Database,
  newId,
  type NotificationRow,
  notifications,
  notificationSettings,
  pushSubscriptions,
} from '@go-track/db';
import { isValidTimezone } from '@go-track/sla';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import type { Principal } from '../auth/principal.js';
import { decodeCursor, encodeCursor } from '../common/pagination.js';
import { Problem } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DB } from '../database/database.module.js';
import { CHANNEL_ADAPTERS, type ChannelAdapter } from './channels/channel.js';
import { channelsFor, DEFAULT_TIMEZONE } from './preferences.js';

export interface NotificationListQuery {
  limit: number;
  cursor?: string;
  unread?: boolean | string;
}

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CHANNEL_ADAPTERS) private readonly adapters: ChannelAdapter[],
  ) {}

  async list(
    principal: Principal,
    query: NotificationListQuery,
  ): Promise<Schema<'NotificationPage'>> {
    const filters: SQL[] = [eq(notifications.userId, principal.id)];
    if (query.unread === true || query.unread === 'true')
      filters.push(isNull(notifications.readAt));
    const after = decodeCursor(query.cursor);
    if (after) filters.push(lt(notifications.id, after));
    const rows = await this.db
      .select()
      .from(notifications)
      .where(and(...filters))
      .orderBy(desc(notifications.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      data: page.map(toNotificationDto),
      nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!.id) : null,
      unreadCount: await this.unreadCount(principal.id),
    };
  }

  async markRead(
    principal: Principal,
    body: Schema<'MarkReadRequest'>,
  ): Promise<Schema<'UnreadCount'>> {
    if (!body.all && !body.ids?.length) {
      throw Problem.badRequest('Indica qué notificaciones marcar', [
        { path: 'body', message: 'Usa ids o all' },
      ]);
    }
    const filters: SQL[] = [eq(notifications.userId, principal.id), isNull(notifications.readAt)];
    if (!body.all) filters.push(inArray(notifications.id, body.ids!));
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(...filters));
    return { unreadCount: await this.unreadCount(principal.id) };
  }

  async settings(principal: Principal): Promise<Schema<'NotificationSettings'>> {
    const [row] = await this.db
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, principal.id));
    return {
      timezone: row?.timezone ?? DEFAULT_TIMEZONE,
      quietHours:
        row?.quietStart && row.quietEnd ? { start: row.quietStart, end: row.quietEnd } : null,
      channels: channelsFor(row?.channels),
      availableChannels: this.adapters.filter((a) => a.enabled).map((a) => a.channel),
    };
  }

  async updateSettings(
    principal: Principal,
    body: Schema<'UpdateNotificationSettingsRequest'>,
  ): Promise<Schema<'NotificationSettings'>> {
    if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
      throw Problem.badRequest('Zona horaria inválida', [
        { path: 'body.timezone', message: 'Usa una zona IANA, por ejemplo America/Santiago' },
      ]);
    }
    if (body.quietHours && body.quietHours.start === body.quietHours.end) {
      throw Problem.badRequest('Horario de silencio inválido', [
        { path: 'body.quietHours', message: 'El inicio y el fin no pueden ser iguales' },
      ]);
    }
    const [current] = await this.db
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, principal.id));
    const values = {
      timezone: body.timezone ?? current?.timezone ?? DEFAULT_TIMEZONE,
      quietStart:
        body.quietHours !== undefined
          ? (body.quietHours?.start ?? null)
          : (current?.quietStart ?? null),
      quietEnd:
        body.quietHours !== undefined
          ? (body.quietHours?.end ?? null)
          : (current?.quietEnd ?? null),
      channels: { ...(current?.channels ?? {}), ...(body.channels ?? {}) },
      updatedAt: new Date(),
    };
    await this.db
      .insert(notificationSettings)
      .values({ userId: principal.id, ...values })
      .onConflictDoUpdate({ target: notificationSettings.userId, set: values });
    return this.settings(principal);
  }

  async pushConfig(principal: Principal): Promise<Schema<'PushConfig'>> {
    const rows = await this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, principal.id))
      .orderBy(desc(pushSubscriptions.createdAt));
    const push = this.adapters.find((a) => a.channel === 'push');
    return {
      publicKey: push?.enabled ? (this.config.VAPID_PUBLIC_KEY ?? null) : null,
      subscriptions: rows.map(toSubscriptionDto),
    };
  }

  async subscribe(
    principal: Principal,
    body: Schema<'CreatePushSubscriptionRequest'>,
  ): Promise<Schema<'PushSubscription'>> {
    if (!body.endpoint.startsWith('https://')) {
      throw Problem.badRequest('Suscripción inválida', [
        { path: 'body.endpoint', message: 'El endpoint debe ser https' },
      ]);
    }
    const values = {
      userId: principal.id,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      userAgent: body.userAgent ?? null,
    };
    const [row] = await this.db
      .insert(pushSubscriptions)
      .values({ id: newId(), endpoint: body.endpoint, ...values })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values })
      .returning();
    return toSubscriptionDto(row!);
  }

  async unsubscribe(principal: Principal, id: string): Promise<void> {
    const removed = await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, principal.id)))
      .returning({ id: pushSubscriptions.id });
    if (!removed.length) throw Problem.notFound('El dispositivo no existe');
  }

  private async unreadCount(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return row!.count;
  }
}

function toNotificationDto(row: NotificationRow): Schema<'Notification'> {
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    priority: row.priority,
    title: row.title,
    body: row.body,
    link: row.link,
    entityType: row.entityType,
    entityId: row.entityId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toSubscriptionDto(row: typeof pushSubscriptions.$inferSelect): Schema<'PushSubscription'> {
  return { id: row.id, userAgent: row.userAgent, createdAt: row.createdAt.toISOString() };
}
