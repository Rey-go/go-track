import { type Database, pushSubscriptions } from '@go-track/db';
import { eq } from 'drizzle-orm';
import webpush from 'web-push';
import type { AppConfig } from '../../config/config.js';
import type { ChannelAdapter, DeliveryTarget, SendResult } from './channel.js';

/** Web Push (VAPID) a todos los dispositivos registrados de la persona. */
export class PushChannel implements ChannelAdapter {
  readonly channel = 'push' as const;
  readonly enabled: boolean;

  constructor(
    private readonly config: AppConfig,
    private readonly db: Database,
  ) {
    this.enabled = !!(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
  }

  async send({ user, notification, url }: DeliveryTarget): Promise<SendResult> {
    const subscriptions = await this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id));
    if (!subscriptions.length) return 'skipped';

    const payload = JSON.stringify({
      title: notification.title,
      body: notification.body,
      url,
      tag: notification.entityId ?? notification.id,
      priority: notification.priority,
    });
    let delivered = 0;
    let lastError: unknown;
    for (const sub of subscriptions) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          {
            vapidDetails: {
              subject: this.config.VAPID_SUBJECT,
              publicKey: this.config.VAPID_PUBLIC_KEY!,
              privateKey: this.config.VAPID_PRIVATE_KEY!,
            },
            TTL: 24 * 60 * 60,
            urgency: notification.priority === 'normal' ? 'normal' : 'high',
          },
        );
        delivered++;
        await this.db
          .update(pushSubscriptions)
          .set({ lastUsedAt: new Date() })
          .where(eq(pushSubscriptions.id, sub.id));
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // El navegador dio de baja la suscripción: se elimina.
          await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        } else {
          lastError = error;
        }
      }
    }
    if (delivered) return 'sent';
    if (lastError) throw lastError;
    return 'skipped';
  }
}
