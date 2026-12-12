import type { AppConfig } from '../../config/config.js';
import type { ChannelAdapter, DeliveryTarget, SendResult } from './channel.js';
import type { GraphClient } from './graph.client.js';

/**
 * Aviso en el feed de actividad de Teams (Graph sendActivityNotification). Requiere que la app
 * de go-track para Teams esté instalada para la persona y el permiso TeamsActivity.Send.
 */
export class TeamsChannel implements ChannelAdapter {
  readonly channel = 'teams' as const;
  readonly enabled: boolean;

  constructor(
    config: AppConfig,
    private readonly graph: GraphClient,
  ) {
    this.enabled = graph.configured && config.TEAMS_NOTIFICATIONS;
  }

  async send({ user, notification, url }: DeliveryTarget): Promise<SendResult> {
    if (!user.entraOid) return 'skipped';
    await this.graph.post(`/users/${user.entraOid}/teamwork/sendActivityNotification`, {
      topic: { source: 'text', value: 'go-track', webUrl: url },
      activityType: 'systemDefault',
      previewText: { content: notification.title.slice(0, 150) },
      templateParameters: [
        {
          name: 'systemDefaultText',
          value: `${notification.title}: ${notification.body}`.slice(0, 400),
        },
      ],
    });
    return 'sent';
  }
}
