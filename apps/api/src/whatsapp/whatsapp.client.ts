import type { AppConfig } from '../config/config.js';
import { PermanentChannelError } from '../notifications/channels/channel.js';

/** Envío de mensajes por la WhatsApp Business Cloud API de Meta. */
export interface WhatsAppApi {
  readonly enabled: boolean;
  /** Texto libre: solo dentro de las 24 h desde el último mensaje de la persona. */
  sendText(to: string, text: string): Promise<void>;
  /** Plantilla aprobada por Meta: para iniciar la conversación (avisos). */
  sendTemplate(to: string, params: string[]): Promise<void>;
}

export const WHATSAPP_API = Symbol('WHATSAPP_API');

const GRAPH = 'https://graph.facebook.com/v21.0';

export class CloudWhatsAppApi implements WhatsAppApi {
  readonly enabled: boolean;

  constructor(
    private readonly config: AppConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.enabled = !!(config.WHATSAPP_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID);
  }

  sendText(to: string, text: string) {
    return this.post({ to, type: 'text', text: { body: text.slice(0, 4096), preview_url: false } });
  }

  sendTemplate(to: string, params: string[]) {
    return this.post({
      to,
      type: 'template',
      template: {
        name: this.config.WHATSAPP_TEMPLATE,
        language: { code: this.config.WHATSAPP_TEMPLATE_LANG },
        components: [
          {
            type: 'body',
            // Meta no acepta saltos de línea ni más de 4 espacios seguidos en los parámetros.
            parameters: params.map((p) => ({
              type: 'text',
              text: p.replace(/\s+/g, ' ').slice(0, 1000),
            })),
          },
        ],
      },
    });
  }

  private async post(message: Record<string, unknown>) {
    const response = await this.fetchImpl(
      `${GRAPH}/${this.config.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.WHATSAPP_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...message,
        }),
      },
    );
    if (response.ok) return;
    const text = (await response.text()).slice(0, 500);
    const error = `WhatsApp ${response.status}: ${text}`;
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new PermanentChannelError(error);
    }
    throw new Error(error);
  }
}
