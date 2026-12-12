import type { NotificationRow } from '@go-track/db';

export type ChannelName = 'push' | 'email' | 'teams' | 'whatsapp';

/** Destinatario de un envío por canal externo. */
export interface DeliveryTarget {
  user: { id: string; email: string; displayName: string; entraOid: string | null };
  notification: NotificationRow;
  /** URL absoluta del enlace de la notificación (o la portada de la app). */
  url: string;
}

/**
 * `sent`: entregado. `skipped`: no aplica (por ejemplo, la persona no tiene dispositivos o no
 * vinculó WhatsApp). Un error lanzado se reintenta, salvo `PermanentChannelError`.
 */
export type SendResult = 'sent' | 'skipped';

export interface ChannelAdapter {
  readonly channel: ChannelName;
  /** El canal está configurado en esta instalación. */
  readonly enabled: boolean;
  send(target: DeliveryTarget): Promise<SendResult>;
}

/** Error que no vale la pena reintentar (datos inválidos, destinatario inexistente). */
export class PermanentChannelError extends Error {}

export const CHANNEL_ADAPTERS = Symbol('CHANNEL_ADAPTERS');
