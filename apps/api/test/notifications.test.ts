import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type ChannelAdapter,
  type ChannelName,
  type DeliveryTarget,
  PermanentChannelError,
  type SendResult,
} from '../src/notifications/channels/channel.js';
import { DeliveryDispatcher } from '../src/notifications/dispatcher.service.js';
import { emailHtml } from '../src/notifications/channels/email.channel.js';
import { NotificationEngine } from '../src/notifications/engine.service.js';
import { quietUntil } from '../src/notifications/preferences.js';
import { SlaWatcher } from '../src/notifications/sla-watcher.service.js';
import { type ProjectFixture, projectFixture } from './fixtures.js';
import { Harness } from './harness.js';

/** Canal falso: registra lo que se envía y puede fallar a pedido. */
class FakeChannel implements ChannelAdapter {
  sent: DeliveryTarget[] = [];
  failures: Error[] = [];
  constructor(
    readonly channel: ChannelName,
    readonly enabled = true,
  ) {}
  async send(target: DeliveryTarget): Promise<SendResult> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.sent.push(target);
    return 'sent';
  }
  to(userId: string) {
    return this.sent.filter((t) => t.user.id === userId).map((t) => t.notification.title);
  }
}

const MINUTE = 60_000;

describe('notificaciones', () => {
  const push = new FakeChannel('push');
  const email = new FakeChannel('email');
  const teams = new FakeChannel('teams', false);
  const h = new Harness();
  let f: ProjectFixture;
  let engine: NotificationEngine;
  let dispatcher: DeliveryDispatcher;

  beforeAll(async () => {
    await h.start({ APP_URL: 'https://track.go-scm.com' }, { channels: [push, email, teams] });
    f = await projectFixture(h, 'ntf');
    engine = h.app.get(NotificationEngine);
    dispatcher = h.app.get(DeliveryDispatcher);
    // Limpia los eventos que generó el fixture.
    while ((await engine.processOutbox()) > 0);
    while ((await dispatcher.dispatch()) > 0);
  });
  afterAll(() => h.stop());
  beforeEach(() => {
    push.sent = [];
    email.sent = [];
  });

  /** Procesa el outbox y envía lo pendiente. */
  const flush = async (now = new Date()) => {
    while ((await engine.processOutbox(50, now)) > 0);
    while ((await dispatcher.dispatch(50, now)) > 0);
  };

  const titles = async (token: string) =>
    (await h.request('GET', '/notifications', { token })).body.data.map(
      (n: { title: string }) => n.title,
    ) as string[];

  const newTicket = async (token: string, body: Record<string, unknown> = {}) => {
    const res = await h.request('POST', '/tickets', {
      token,
      body: {
        projectId: f.projectId,
        type: 'incident',
        priority: 'P3',
        title: 'El forecast no carga',
        description: 'Detalle',
        ...body,
      },
    });
    expect(res.status).toBe(201);
    return res.body as { id: string; code: string };
  };

  describe('preferencias', () => {
    it('valores por defecto y canales disponibles', async () => {
      const res = await h.request('GET', '/me/notification-settings', { token: f.pm.token });
      expect(res.status).toBe(200);
      h.expectContract('getNotificationSettings', res);
      expect(res.body).toMatchObject({
        timezone: 'America/Santiago',
        quietHours: null,
        availableChannels: ['push', 'email'],
      });
      expect(res.body.channels.tickets).toEqual({
        push: true,
        email: false,
        teams: false,
        whatsapp: false,
      });
      expect(res.body.channels.sla.email).toBe(true);
    });

    it('guarda canales por categoría y horario de silencio', async () => {
      const res = await h.request('PUT', '/me/notification-settings', {
        token: f.pm.token,
        body: {
          quietHours: { start: '22:00', end: '07:30' },
          channels: { tickets: { push: true, email: true, teams: false, whatsapp: false } },
        },
      });
      expect(res.status).toBe(200);
      h.expectContract('updateNotificationSettings', res);
      expect(res.body.quietHours).toEqual({ start: '22:00', end: '07:30' });
      expect(res.body.channels.tickets.email).toBe(true);
      expect(res.body.channels.mentions.push).toBe(true);

      const cleared = await h.request('PUT', '/me/notification-settings', {
        token: f.pm.token,
        body: { quietHours: null },
      });
      expect(cleared.body.quietHours).toBeNull();
      expect(cleared.body.channels.tickets.email).toBe(true);

      const bad = await h.request('PUT', '/me/notification-settings', {
        token: f.pm.token,
        body: { timezone: 'Marte/Olympus' },
      });
      expect(bad.status).toBe(400);
      h.expectContract('updateNotificationSettings', bad);
    });

    it('horario de silencio: dentro, fuera y cruzando la medianoche', () => {
      const at = (iso: string) => new Date(iso);
      // 23:30 en Santiago (UTC-3 en diciembre) = 02:30 UTC.
      expect(
        quietUntil(at('2026-12-15T02:30:00Z'), 'America/Santiago', '22:00', '07:30')?.toISOString(),
      ).toBe('2026-12-15T10:30:00.000Z');
      expect(quietUntil(at('2026-12-15T15:00:00Z'), 'America/Santiago', '22:00', '07:30')).toBe(
        null,
      );
      expect(quietUntil(at('2026-12-15T13:00:00Z'), 'UTC', '12:00', '14:00')?.toISOString()).toBe(
        '2026-12-15T14:00:00.000Z',
      );
      expect(quietUntil(at('2026-12-15T13:00:00Z'), 'UTC', null, null)).toBe(null);
    });
  });

  describe('eventos de tickets', () => {
    let ticket: { id: string; code: string };

    it('ticket creado: avisa al PM por la app, push y correo según sus preferencias', async () => {
      ticket = await newTicket(f.customer.token);
      await flush();
      expect(await titles(f.pm.token)).toContain(`Nuevo ticket ${ticket.code} (P3)`);
      expect(push.to(f.pm.id)).toEqual([`Nuevo ticket ${ticket.code} (P3)`]);
      // El PM activó correo para tickets.
      expect(email.to(f.pm.id)).toEqual([`Nuevo ticket ${ticket.code} (P3)`]);
      const sent = email.sent.find((t) => t.user.id === f.pm.id)!;
      expect(sent.url).toBe(`https://track.go-scm.com/tickets/${ticket.code}`);
      // Quien lo creó y quien no es del proyecto no reciben nada.
      expect(await titles(f.customer.token)).toEqual([]);
      expect(await titles(f.outsider.token)).toEqual([]);
    });

    it('asignación: avisa al responsable', async () => {
      const res = await h.request('POST', `/tickets/${ticket.id}/assign`, {
        token: f.pm.token,
        body: { assigneeId: f.consultant.id },
      });
      expect(res.status).toBe(200);
      await flush();
      expect(push.to(f.consultant.id)).toEqual([`Te asignaron ${ticket.code} (P3)`]);
      expect(email.to(f.consultant.id)).toEqual([]);
    });

    it('comentario interno: el cliente no se entera aunque lo mencionen', async () => {
      const res = await h.request('POST', `/tickets/${ticket.id}/comments`, {
        token: f.consultant.token,
        body: {
          body: `Revisando con @${f.pm.email} y @${f.customer.email}`,
          visibility: 'internal',
        },
      });
      expect(res.status).toBe(201);
      await flush();
      expect(push.to(f.pm.id)).toEqual([`Te mencionaron en ${ticket.code}`]);
      expect(await titles(f.customer.token)).toEqual([]);
    });

    it('comentario público: el solicitante recibe el aviso', async () => {
      await h.request('POST', `/tickets/${ticket.id}/comments`, {
        token: f.consultant.token,
        body: { body: 'Ya está corregido', visibility: 'public' },
      });
      await flush();
      expect(await titles(f.customer.token)).toEqual([`Nuevo comentario en ${ticket.code}`]);
    });

    it('cada persona ve y marca solo sus notificaciones', async () => {
      const list = await h.request('GET', '/notifications?limit=1', { token: f.pm.token });
      expect(list.status).toBe(200);
      h.expectContract('listNotifications', list);
      expect(list.body.unreadCount).toBe(2);
      expect(list.body.nextCursor).not.toBeNull();

      // Otro usuario no puede marcar las del PM.
      await h.request('POST', '/notifications/read', {
        token: f.consultant.token,
        body: { ids: [list.body.data[0].id] },
      });
      const one = await h.request('POST', '/notifications/read', {
        token: f.pm.token,
        body: { ids: [list.body.data[0].id] },
      });
      expect(one.status).toBe(200);
      h.expectContract('markNotificationsRead', one);
      expect(one.body.unreadCount).toBe(1);

      const unread = await h.request('GET', '/notifications?unread=true', { token: f.pm.token });
      expect(unread.body.data).toHaveLength(1);

      const all = await h.request('POST', '/notifications/read', {
        token: f.pm.token,
        body: { all: true },
      });
      expect(all.body.unreadCount).toBe(0);
      expect(
        (await h.request('POST', '/notifications/read', { token: f.pm.token, body: {} })).status,
      ).toBe(400);
    });

    it('reprocesar un evento no duplica notificaciones', async () => {
      await h.sql(`update outbox set processed_at = null`);
      const before = await h.sql<{ count: number }>(
        `select count(*)::int as count from notifications`,
      );
      await flush();
      const after = await h.sql<{ count: number }>(
        `select count(*)::int as count from notifications`,
      );
      expect(after[0]!.count).toBe(before[0]!.count);
    });
  });

  describe('envíos por canal', () => {
    it('respeta el horario de silencio, salvo en alertas críticas', async () => {
      const now = new Date();
      const hhmm = (d: Date) => d.toISOString().slice(11, 16);
      await h.request('PUT', '/me/notification-settings', {
        token: f.pm.token,
        body: {
          timezone: 'UTC',
          quietHours: {
            start: hhmm(new Date(now.getTime() - 60 * MINUTE)),
            end: hhmm(new Date(now.getTime() + 60 * MINUTE)),
          },
        },
      });
      const normal = await newTicket(f.customer.token, { title: 'Consulta' });
      await flush(now);
      expect(await titles(f.pm.token)).toContain(`Nuevo ticket ${normal.code} (P3)`);
      expect(push.to(f.pm.id)).toEqual([]);

      const p1 = await newTicket(f.customer.token, { title: 'Producción caída', priority: 'P1' });
      await flush(now);
      expect(push.to(f.pm.id)).toEqual([`🚨 Nuevo ticket ${p1.code} (P1)`]);
      // El P1 también avisa al Delivery Manager del cliente.
      expect(push.to(f.dm.id)).toEqual([`🚨 Nuevo ticket ${p1.code} (P1)`]);

      // Al terminar el silencio sale el aviso pendiente.
      await flush(new Date(now.getTime() + 61 * MINUTE));
      expect(push.to(f.pm.id)).toContain(`Nuevo ticket ${normal.code} (P3)`);
      await h.request('PUT', '/me/notification-settings', {
        token: f.pm.token,
        body: { quietHours: null },
      });
    });

    it('reintenta con espera creciente y abandona los errores permanentes', async () => {
      push.failures = [new Error('timeout')];
      const now = new Date();
      const t = await newTicket(f.customer.token, { title: 'Reintento' });
      await flush(now);
      expect(push.to(f.pm.id)).toEqual([]);
      const [pending] = await h.sql<{ status: string; attempts: number; last_error: string }>(
        `select d.status, d.attempts, d.last_error from notification_deliveries d
         join notifications n on n.id = d.notification_id
         where n.entity_id = $1 and n.user_id = $2 and d.channel = 'push'`,
        [t.id, f.pm.id],
      );
      expect(pending).toMatchObject({ status: 'pending', attempts: 1, last_error: 'timeout' });

      await flush(new Date(now.getTime() + 2 * MINUTE));
      expect(push.to(f.pm.id)).toEqual([`Nuevo ticket ${t.code} (P3)`]);

      push.failures = [new PermanentChannelError('suscripción inválida')];
      const t2 = await newTicket(f.customer.token, { title: 'Permanente' });
      await flush(now);
      const [failed] = await h.sql<{ status: string }>(
        `select d.status from notification_deliveries d
         join notifications n on n.id = d.notification_id
         where n.entity_id = $1 and n.user_id = $2 and d.channel = 'push'`,
        [t2.id, f.pm.id],
      );
      expect(failed!.status).toBe('failed');
    });

    it('registro de dispositivos para push', async () => {
      const config = await h.request('GET', '/me/push-subscriptions', { token: f.pm.token });
      expect(config.status).toBe(200);
      h.expectContract('getPushConfig', config);
      expect(config.body).toEqual({ publicKey: null, subscriptions: [] });

      const body = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
        keys: { p256dh: 'BOr1', auth: 'k1' },
        userAgent: 'Chrome Android',
      };
      const created = await h.request('POST', '/me/push-subscriptions', {
        token: f.pm.token,
        body,
      });
      expect(created.status).toBe(201);
      h.expectContract('createPushSubscription', created);
      // El mismo navegador con otra cuenta pasa a la nueva cuenta.
      const moved = await h.request('POST', '/me/push-subscriptions', {
        token: f.consultant.token,
        body,
      });
      expect(moved.body.id).toBe(created.body.id);
      expect(
        (
          await h.request('DELETE', `/me/push-subscriptions/${created.body.id}`, {
            token: f.pm.token,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await h.request('DELETE', `/me/push-subscriptions/${created.body.id}`, {
            token: f.consultant.token,
          })
        ).status,
      ).toBe(204);
      const insecure = await h.request('POST', '/me/push-subscriptions', {
        token: f.pm.token,
        body: { ...body, endpoint: 'http://example.com/x' },
      });
      expect(insecure.status).toBe(400);
    });

    it('correo con la marca de Go y contenido escapado', () => {
      const html = emailHtml('Ticket <GT-1>', 'Línea 1\nLínea 2', 'https://x/t?a=1&b=2');
      expect(html).toContain('Ticket &#60;GT-1&#62;');
      expect(html).toContain('Línea 1<br>Línea 2');
      expect(html).toContain('href="https://x/t?a=1&#38;b=2"');
      expect(html).toContain('#0b1f3a');
    });
  });

  describe('SLA, horas y facturación', () => {
    it('alerta de SLA al 75 % y vencido, una sola vez por umbral', async () => {
      const watcher = h.app.get(SlaWatcher);
      const t = await newTicket(f.customer.token, { title: 'SLA' });
      await h.request('POST', `/tickets/${t.id}/assign`, {
        token: f.pm.token,
        body: { assigneeId: f.consultant2.id },
      });
      await flush();
      push.sent = [];
      email.sent = [];

      // Primera respuesta: 240 min en 24x7. A los 190 min va en 79 %.
      const start = Date.now();
      await watcher.scan(new Date(start + 190 * MINUTE));
      await flush();
      expect(push.to(f.consultant2.id)).toEqual([`SLA de primera respuesta al 75 % en ${t.code}`]);
      expect(push.to(f.pm.id).filter((m) => m.includes(t.code))).toEqual([]);
      // Por defecto, el SLA también va por correo.
      expect(email.to(f.consultant2.id)).toHaveLength(1);

      push.sent = [];
      await watcher.scan(new Date(start + 195 * MINUTE));
      await flush();
      expect(push.to(f.consultant2.id)).toEqual([]);

      push.sent = [];
      await watcher.scan(new Date(start + 245 * MINUTE));
      await flush();
      const breached = `⏰ SLA de primera respuesta vencido en ${t.code}`;
      expect(push.to(f.consultant2.id)).toEqual([breached]);
      const about = (id: string) => push.to(id).filter((m) => m.includes(t.code));
      expect(about(f.pm.id)).toEqual([breached]);
      expect(about(f.dm.id)).toEqual([breached]);
      const [clock] = await h.sql<{ alert_level: number; breached: boolean }>(
        `select alert_level, breached from sla_clocks where ticket_id = $1 and metric = 'first_response'`,
        [t.id],
      );
      expect(clock).toEqual({ alert_level: 100, breached: true });
    });

    it('horas enviadas avisan al PM y la decisión al consultor', async () => {
      const entry = await h.request('POST', '/time-entries', {
        token: f.consultant.token,
        body: {
          projectId: f.projectId,
          date: '2026-03-02',
          minutes: 90,
          description: 'Análisis',
        },
      });
      await h.request('POST', '/time-entries/submit', {
        token: f.consultant.token,
        body: { ids: [entry.body.id] },
      });
      await flush();
      expect(await titles(f.pm.token)).toContain('Horas por aprobar');
      const pmList = await h.request('GET', '/notifications', { token: f.pm.token });
      const pending = pmList.body.data.find(
        (n: { title: string }) => n.title === 'Horas por aprobar',
      );
      expect(pending.body).toBe('ntf-consultor envió 1,5 h (1 registros)');

      await h.request('POST', '/time-entries/decide', {
        token: f.pm.token,
        body: { ids: [entry.body.id], decision: 'reject', reason: 'Falta el ticket' },
      });
      await flush();
      const mine = await h.request('GET', '/notifications', { token: f.consultant.token });
      expect(mine.body.data[0]).toMatchObject({
        title: 'Tus horas fueron rechazadas',
        body: '1 registro(s) rechazados: Falta el ticket',
        category: 'time',
      });
    });

    it('hito listo para facturar: Finanzas y el DM, no el PM', async () => {
      const milestone = await h.request('POST', `/projects/${f.projectId}/billing-milestones`, {
        token: f.finance.token,
        body: { name: 'Kickoff', amount: '1000', dueDate: '2026-02-01' },
      });
      await h.request('PATCH', `/billing-milestones/${milestone.body.id}`, {
        token: f.finance.token,
        body: { status: 'ready' },
      });
      await flush();
      expect(await titles(f.finance.token)).toEqual(['Hito listo para facturar']);
      expect(await titles(f.dm.token)).toContain('Hito listo para facturar');
      expect(await titles(f.pm.token)).not.toContain('Hito listo para facturar');
      // Facturación va por correo por defecto.
      expect(email.to(f.finance.id)).toEqual(['Hito listo para facturar']);
    });
  });
});
