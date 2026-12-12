import type { Database } from '@go-track/db';
import type { AppConfig } from '../../config/config.js';
import type { ChannelAdapter } from './channel.js';
import { EmailChannel } from './email.channel.js';
import { GraphClient } from './graph.client.js';
import { PushChannel } from './push.channel.js';
import { TeamsChannel } from './teams.channel.js';
import { WhatsAppChannel } from './whatsapp.channel.js';
import type { WhatsAppApi } from '../../whatsapp/whatsapp.client.js';

/** Canales reales según la configuración. Los que no están configurados quedan desactivados. */
export function defaultChannels(
  config: AppConfig,
  db: Database,
  whatsapp: WhatsAppApi,
): ChannelAdapter[] {
  const graph = new GraphClient(config);
  return [
    new PushChannel(config, db),
    new EmailChannel(config, graph),
    new TeamsChannel(config, graph),
    new WhatsAppChannel(whatsapp, db),
  ];
}
