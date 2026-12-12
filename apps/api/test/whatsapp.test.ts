import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeliveryDispatcher } from '../src/notifications/dispatcher.service.js';
import { NotificationEngine } from '../src/notifications/engine.service.js';
import type { WhatsAppApi } from '../src/whatsapp/whatsapp.client.js';
import { type ProjectFixture, projectFixture } from './fixtures.js';
import { Harness } from './harness.js';

class FakeWhatsApp implements WhatsAppApi {
  readonly enabled = true;
  texts: { to: string; text: string }[] = [];
  templates: { to: string; params: string[] }[] = [];
  async sendText(to: string, text: string) {
    this.texts.push({ to, text });
  }
  async sendTemplate(to: string, params: string[]) {
    this.templates.push({ to, params });
  }
  last(to: string) {
    return this.texts.filter((t) => t.to === to).at(-1)?.text ?? '';
  }
}

const SECRET = 'secreto-de-meta';
const CONSULTANT_PHONE = '56977776666';

describe('WhatsApp', () => {
  const wa = new FakeWhatsApp();
  const h = new Harness();
  let f: ProjectFixture;
  let seq = 0;

  beforeAll(async () => {
    await h.start(
      {
        WHATSAPP_APP_SECRET: SECRET,
        WHATSAPP_VERIFY_TOKEN: 'verifica-123',
        WHATSAPP_DISPLAY_NUMBER: '+56 9 1111 2222',
      },
      { whatsapp: wa },
    );
    f = await projectFixture(h, 'wsp');
  });
  afterAll(() => h.stop());
  beforeEach(() => {
    wa.texts = [];
    wa.templates = [];
  });

  const payload = (from: string, text: string, id = `wamid.${++seq}`) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: '123' },
              messages: [{ from, id, timestamp: '1700000000', type: 'text', text: { body: text } }],
            },
          },
        ],
      },
    ],
  });

  const send = async (from: string, text: string, id?: string) => {
    const body = payload(from, text, id);
    const signature = createHmac('sha256', SECRET).update(JSON.stringify(body)).digest('hex');
    const res = await h.request('POST', '/whatsapp/webhook', {
      body,
      headers: { 'x-hub-signature-256': `sha256=${signature}` },
    });
    expect(res.status).toBe(200);
    h.expectContract('receiveWhatsAppWebhook', res);
    return wa.last(from);
  };

  const linkCode = async (token: string) => {
    const res = await h.request('POST', '/me/whatsapp/link', { token });
    expect(res.status).toBe(201);
    return res.body as { code: string; message: string; url: string };
  };

  describe('webhook', () => {
    it('Meta verifica el webhook con el token acordado', async () => {
      const ok = await h.request(
        'GET',
        '/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verifica-123&hub.challenge=987',
      );
      expect(ok.status).toBe(200);
      expect(ok.body).toBe(987);
      expect(String(ok.headers['content-type'])).toContain('text/plain');
      const bad = await h.request(
        'GET',
        '/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=987',
      );
      expect(bad.status).toBe(403);
    });

    it('rechaza mensajes sin firma o con firma falsa', async () => {
      const body = payload(CONSULTANT_PHONE, 'mis tickets');
      expect((await h.request('POST', '/whatsapp/webhook', { body })).status).toBe(401);
      const forged = await h.request('POST', '/whatsapp/webhook', {
        body,
        headers: { 'x-hub-signature-256': 'sha256=' + 'a'.repeat(64) },
      });
      expect(forged.status).toBe(401);
      h.expectContract('receiveWhatsAppWebhook', forged);
      expect(wa.texts).toEqual([]);
    });

    it('un número no vinculado no puede operar', async () => {
      expect(await send('56900000000', 'mis tickets')).toContain('no está vinculado');
    });
  });

  describe('vincular', () => {
    it('el código se envía desde el WhatsApp de la persona', async () => {
      const status = await h.request('GET', '/me/whatsapp', { token: f.consultant.token });
      h.expectContract('getWhatsAppLink', status);
      expect(status.body).toMatchObject({
        enabled: true,
        linked: false,
        phone: null,
        businessNumber: '+56 9 1111 2222',
      });

      const link = await linkCode(f.consultant.token);
      expect(link.code).toMatch(/^[A-Z2-9]{8}$/);
      expect(link.message).toBe(`vincular ${link.code}`);
      expect(link.url).toBe(`https://wa.me/56911112222?text=vincular%20${link.code}`);

      const id = `wamid.link-${link.code}`;
      expect(await send(CONSULTANT_PHONE, link.message.toLowerCase(), id)).toContain('✅ Listo');
      const linked = await h.request('GET', '/me/whatsapp', { token: f.consultant.token });
      expect(linked.body).toMatchObject({
        linked: true,
        phone: `+${CONSULTANT_PHONE}`,
        pendingExpiresAt: null,
      });

      // Meta reintenta el mismo mensaje: no se procesa dos veces.
      wa.texts = [];
      await send(CONSULTANT_PHONE, link.message, id);
      expect(wa.texts).toEqual([]);

      // El código ya se usó.
      expect(await send('56955554444', link.message)).toContain('Código inválido');
    });

    it('un número vinculado no se puede tomar desde otra cuenta', async () => {
      const link = await linkCode(f.pm.token);
      expect(await send(CONSULTANT_PHONE, link.message)).toContain('ya está vinculado');
    });

    it('limita los intentos fallidos por número', async () => {
      const phone = '56933332222';
      for (let i = 0; i < 5; i++) {
        expect(await send(phone, 'vincular ZZZZZZZZ')).toContain('Código inválido');
      }
      const link = await linkCode(f.consultant2.token);
      expect(await send(phone, link.message)).toContain('Demasiados intentos');
    });
  });

  describe('comandos', () => {
    let ticket: { id: string; code: string };

    beforeAll(async () => {
      const res = await h.request('POST', '/tickets', {
        token: f.customer.token,
        body: {
          projectId: f.projectId,
          type: 'incident',
          priority: 'P3',
          title: 'Error en el job de forecast',
          description: 'Detalle',
        },
      });
      ticket = res.body;
      await h.request('POST', `/tickets/${ticket.id}/assign`, {
        token: f.pm.token,
        body: { assigneeId: f.consultant.id },
      });
    });

    it('ayuda y comandos desconocidos', async () => {
      expect(await send(CONSULTANT_PHONE, 'ayuda')).toContain('*mis tickets*');
      expect(await send(CONSULTANT_PHONE, 'abracadabra')).toMatch(/^No entendí/);
    });

    it('mis tickets y ver un ticket', async () => {
      const mine = await send(CONSULTANT_PHONE, 'Mis tickets');
      expect(mine).toContain(`*${ticket.code}* P3 Asignado — Error en el job de forecast`);
      expect(mine).toContain('vence');
      const detail = await send(CONSULTANT_PHONE, `ver ${ticket.code.toLowerCase()}`);
      expect(detail).toContain(`*${ticket.code}* · P3 · Asignado`);
      expect(detail).toContain(`/tickets/${ticket.code}`);
    });

    it('los permisos son los de la cuenta vinculada', async () => {
      // Un consultor no asigna tickets, tampoco por WhatsApp.
      expect(await send(CONSULTANT_PHONE, `tomar ${ticket.code}`)).toBe(
        'No se pudo: No puedes asignar este ticket',
      );
      expect(await send(CONSULTANT_PHONE, 'ver GT-999999')).toBe('No se pudo: El ticket no existe');
    });

    it('comentar, cargar horas y resolver', async () => {
      expect(await send(CONSULTANT_PHONE, `comentar ${ticket.code} Revisando el job`)).toBe(
        `💬 Comentario agregado a ${ticket.code}.`,
      );
      const comments = await h.request('GET', `/tickets/${ticket.id}/comments`, {
        token: f.pm.token,
      });
      expect(comments.body.data.at(-1)).toMatchObject({
        body: 'Revisando el job',
        authorId: f.consultant.id,
      });

      expect(await send(CONSULTANT_PHONE, `cargar 1,5h ${ticket.code} análisis del job`)).toContain(
        `Registré 1,5 h en ${ticket.code}`,
      );
      const entries = await h.request('GET', `/time-entries?ticketId=${ticket.id}`, {
        token: f.consultant.token,
      });
      expect(entries.body.data[0]).toMatchObject({
        minutes: 90,
        description: 'análisis del job',
        status: 'draft',
        billable: true,
      });
      expect(await send(CONSULTANT_PHONE, `cargar 30m ${ticket.code} reunión`)).toContain('30 min');

      expect(await send(CONSULTANT_PHONE, `resolver ${ticket.code} job corregido`)).toBe(
        `✅ ${ticket.code} quedó resuelto.`,
      );
      const after = await h.request('GET', `/tickets/${ticket.id}`, { token: f.pm.token });
      expect(after.body.status).toBe('resolved');
    });
  });

  describe('avisos por WhatsApp', () => {
    it('usa la plantilla aprobada con el número vinculado', async () => {
      const engine = h.app.get(NotificationEngine);
      const dispatcher = h.app.get(DeliveryDispatcher);
      const flush = async () => {
        while ((await engine.processOutbox()) > 0);
        while ((await dispatcher.dispatch()) > 0);
      };
      await flush();
      wa.templates = [];
      await h.request('PUT', '/me/notification-settings', {
        token: f.consultant.token,
        body: {
          channels: { tickets: { push: false, email: false, teams: false, whatsapp: true } },
        },
      });
      const res = await h.request('POST', '/tickets', {
        token: f.customer.token,
        body: {
          projectId: f.projectId,
          type: 'request',
          priority: 'P3',
          title: 'Nuevo usuario',
          description: 'Detalle',
        },
      });
      await h.request('POST', `/tickets/${res.body.id}/assign`, {
        token: f.pm.token,
        body: { assigneeId: f.consultant.id },
      });
      await flush();
      expect(wa.templates.filter((t) => t.to === CONSULTANT_PHONE)).toEqual([
        {
          to: CONSULTANT_PHONE,
          params: [
            `Te asignaron ${res.body.code} (P3)`,
            `Nuevo usuario · http://localhost:3001/tickets/${res.body.code}`,
          ],
        },
      ]);
    });

    it('al desvincular, el número deja de operar', async () => {
      const res = await h.request('DELETE', '/me/whatsapp', { token: f.consultant.token });
      expect(res.status).toBe(204);
      const status = await h.request('GET', '/me/whatsapp', { token: f.consultant.token });
      expect(status.body.linked).toBe(false);
      expect(await send(CONSULTANT_PHONE, 'mis tickets')).toContain('no está vinculado');
    });
  });
});
