import { type Database, whatsappLinks } from '@go-track/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { WhatsAppApi } from '../../whatsapp/whatsapp.client.js';
import type { ChannelAdapter, DeliveryTarget, SendResult } from './channel.js';

/** Aviso por WhatsApp con la plantilla aprobada, al número que la persona vinculó. */
export class WhatsAppChannel implements ChannelAdapter {
  readonly channel = 'whatsapp' as const;

  constructor(
    private readonly api: WhatsAppApi,
    private readonly db: Database,
  ) {}

  get enabled() {
    return this.api.enabled;
  }

  async send({ user, notification, url }: DeliveryTarget): Promise<SendResult> {
    const [link] = await this.db
      .select({ phone: whatsappLinks.phone })
      .from(whatsappLinks)
      .where(and(eq(whatsappLinks.userId, user.id), isNotNull(whatsappLinks.linkedAt)));
    if (!link?.phone) return 'skipped';
    await this.api.sendTemplate(link.phone, [notification.title, `${notification.body} · ${url}`]);
    return 'sent';
  }
}
