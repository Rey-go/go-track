import type { AppConfig } from '../../config/config.js';
import type { ChannelAdapter, DeliveryTarget, SendResult } from './channel.js';
import type { GraphClient } from './graph.client.js';

/** Correo con Microsoft Graph (sendMail) desde el buzón de go-track. */
export class EmailChannel implements ChannelAdapter {
  readonly channel = 'email' as const;
  readonly enabled: boolean;

  constructor(
    private readonly config: AppConfig,
    private readonly graph: GraphClient,
  ) {
    this.enabled = graph.configured && !!config.MAIL_SENDER;
  }

  async send({ user, notification, url }: DeliveryTarget): Promise<SendResult> {
    await this.graph.post(`/users/${encodeURIComponent(this.config.MAIL_SENDER!)}/sendMail`, {
      message: {
        subject: `[go-track] ${notification.title}`,
        importance: notification.priority === 'normal' ? 'normal' : 'high',
        body: {
          contentType: 'HTML',
          content: emailHtml(notification.title, notification.body, url),
        },
        toRecipients: [{ emailAddress: { address: user.email, name: user.displayName } }],
      },
      saveToSentItems: false,
    });
    return 'sent';
  }
}

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function emailHtml(title: string, body: string, url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0b1f3a;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:bold">go<span style="color:#f5a623">-track</span></td></tr>
<tr><td style="padding:24px"><h1 style="font-size:18px;color:#0b1f3a;margin:0 0 12px">${escape(title)}</h1>
<p style="font-size:14px;color:#333333;line-height:1.5;margin:0 0 20px">${escape(body).replace(/\n/g, '<br>')}</p>
<a href="${escape(url)}" style="display:inline-block;background:#f5a623;color:#0b1f3a;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px">Abrir en go-track</a></td></tr>
<tr><td style="padding:12px 24px;font-size:12px;color:#888888;border-top:1px solid #eeeeee">Puedes cambiar qué avisos recibes en Preferencias de notificación.</td></tr>
</table></td></tr></table></body></html>`;
}
