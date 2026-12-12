import type { Schema } from '@go-track/contracts';
import {
  type Database,
  notificationSettings,
  users,
  whatsappInbound,
  whatsappLinks,
} from '@go-track/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { DateTime } from 'luxon';
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { Problem } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DB } from '../database/database.module.js';
import { DEFAULT_TIMEZONE } from '../notifications/preferences.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { TimeService } from '../time/time.service.js';
import { UsersService } from '../users/users.service.js';
import { WHATSAPP_API, type WhatsAppApi } from './whatsapp.client.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_TTL_MINUTES = 10;
const MAX_LINK_FAILURES_PER_HOUR = 5;
const IP = 'whatsapp';

const STATUS_LABEL: Record<string, string> = {
  new: 'Nuevo',
  assigned: 'Asignado',
  in_progress: 'En progreso',
  waiting_customer: 'Esperando al cliente',
  resolved: 'Resuelto',
  closed: 'Cerrado',
  cancelled: 'Cancelado',
};

export const HELP = [
  '*go-track por WhatsApp*',
  '• *mis tickets*: tus tickets abiertos',
  '• *ver GT-1042*: detalle y SLA',
  '• *tomar GT-1042*: asignártelo',
  '• *comentar GT-1042 texto*: agregar un comentario',
  '• *resolver GT-1042 texto*: marcarlo resuelto',
  '• *cargar 2h GT-1042 descripción*: registrar horas (también 30m o 1,5h)',
].join('\n');

/** Mensaje entrante ya extraído del webhook de Meta. */
interface Inbound {
  id: string;
  from: string;
  text: string;
}

const hashCode = (code: string) => createHash('sha256').update(code.toUpperCase()).digest('hex');

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WHATSAPP_API) private readonly api: WhatsAppApi,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(TimeService) private readonly time: TimeService,
  ) {}

  // ---------------------------------------------------------------------------
  // Vínculo desde la app
  // ---------------------------------------------------------------------------

  async status(principal: Principal): Promise<Schema<'WhatsAppLink'>> {
    const [row] = await this.db
      .select()
      .from(whatsappLinks)
      .where(eq(whatsappLinks.userId, principal.id));
    const pending =
      row?.pendingExpiresAt && row.pendingExpiresAt > new Date() ? row.pendingExpiresAt : null;
    return {
      enabled: this.api.enabled,
      linked: !!row?.linkedAt,
      phone: row?.linkedAt && row.phone ? `+${row.phone}` : null,
      linkedAt: row?.linkedAt?.toISOString() ?? null,
      pendingExpiresAt: pending?.toISOString() ?? null,
      businessNumber: this.config.WHATSAPP_DISPLAY_NUMBER ?? null,
    };
  }

  async startLink(principal: Principal): Promise<Schema<'WhatsAppLinkCode'>> {
    if (!this.api.enabled) {
      throw Problem.conflict('whatsapp_disabled', 'WhatsApp no está configurado en go-track');
    }
    const code = Array.from(
      { length: CODE_LENGTH },
      () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
    ).join('');
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60_000);
    const values = { pendingCodeHash: hashCode(code), pendingExpiresAt: expiresAt };
    await this.db
      .insert(whatsappLinks)
      .values({ userId: principal.id, ...values })
      .onConflictDoUpdate({ target: whatsappLinks.userId, set: values });
    const message = `vincular ${code}`;
    const digits = this.config.WHATSAPP_DISPLAY_NUMBER?.replace(/\D/g, '');
    return {
      code,
      message,
      expiresAt: expiresAt.toISOString(),
      url: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null,
    };
  }

  async unlink(principal: Principal, ip: string): Promise<void> {
    const removed = await this.db
      .delete(whatsappLinks)
      .where(eq(whatsappLinks.userId, principal.id))
      .returning({ phone: whatsappLinks.phone, linkedAt: whatsappLinks.linkedAt });
    if (removed[0]?.linkedAt) {
      await this.audit.record({
        actorId: principal.id,
        action: 'whatsapp.unlinked',
        entityType: 'user',
        entityId: principal.id,
        before: { phone: removed[0].phone },
        ip,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Webhook de Meta
  // ---------------------------------------------------------------------------

  /** Verificación inicial del webhook: devuelve el desafío o null si el token no coincide. */
  verify(mode?: string, token?: string, challenge?: string): string | null {
    const expected = this.config.WHATSAPP_VERIFY_TOKEN;
    if (mode !== 'subscribe' || !expected || !token || !challenge) return null;
    return safeEqual(token, expected) ? challenge : null;
  }

  /** Valida la firma X-Hub-Signature-256 del cuerpo exacto que envió Meta. */
  validSignature(rawBody: Buffer | undefined, signature: string | undefined): boolean {
    const secret = this.config.WHATSAPP_APP_SECRET;
    if (!secret || !rawBody || !signature?.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    return safeEqual(signature.slice(7), expected);
  }

  /** Procesa un webhook ya validado. Nunca lanza: Meta solo necesita un 200. */
  async receive(payload: unknown): Promise<void> {
    for (const message of extractMessages(payload)) {
      try {
        await this.handle(message);
      } catch (error) {
        this.logger.error(`Mensaje ${message.id}: ${(error as Error).message}`);
      }
    }
  }

  private async handle(message: Inbound) {
    const from = message.from.replace(/\D/g, '');
    const text = message.text.trim();
    const command = text.split(/\s+/)[0]?.toLowerCase() ?? '';

    // Meta reintenta: un mensaje ya procesado no se ejecuta otra vez.
    const fresh = await this.db
      .insert(whatsappInbound)
      .values({ messageId: message.id, phone: from, command: command.slice(0, 30) })
      .onConflictDoNothing()
      .returning({ id: whatsappInbound.messageId });
    if (!fresh.length) return;

    const linkMatch = /^vincular\s+([a-z0-9]{4,16})$/i.exec(text);
    if (linkMatch) {
      await this.reply(from, await this.link(message.id, from, linkMatch[1]!));
      return;
    }

    const [link] = await this.db
      .select({ user: users })
      .from(whatsappLinks)
      .innerJoin(users, eq(users.id, whatsappLinks.userId))
      .where(and(eq(whatsappLinks.phone, from), isNotNull(whatsappLinks.linkedAt)));
    if (!link) {
      await this.reply(
        from,
        'Este número no está vinculado a go-track. Vincúlalo desde la app: Perfil → WhatsApp.',
      );
      return;
    }
    if (link.user.status !== 'active') {
      await this.reply(from, 'Tu acceso a go-track no está activo.');
      return;
    }
    await this.db
      .update(whatsappInbound)
      .set({ userId: link.user.id })
      .where(eq(whatsappInbound.messageId, message.id));

    const principal = await this.users.principalFor(link.user);
    let answer: string;
    try {
      answer = await this.run(principal, text);
    } catch (error) {
      if (!(error instanceof Problem)) {
        await this.reply(from, 'Ocurrió un error. Intenta de nuevo en unos minutos.');
        throw error;
      }
      answer = `No se pudo: ${error.detail ?? error.title}`;
    }
    await this.reply(from, answer);
  }

  /** Vincula el número que escribió con la cuenta que generó el código. */
  private async link(messageId: string, phone: string, code: string): Promise<string> {
    const [failures] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(whatsappInbound)
      .where(
        and(
          eq(whatsappInbound.phone, phone),
          eq(whatsappInbound.command, 'vincular'),
          eq(whatsappInbound.ok, false),
          gt(whatsappInbound.receivedAt, new Date(Date.now() - 60 * 60_000)),
        ),
      );
    if (failures!.count >= MAX_LINK_FAILURES_PER_HOUR) {
      return 'Demasiados intentos. Espera una hora y pide un código nuevo en go-track.';
    }
    const fail = async (text: string) => {
      await this.db
        .update(whatsappInbound)
        .set({ ok: false })
        .where(eq(whatsappInbound.messageId, messageId));
      return text;
    };

    const [pending] = await this.db
      .select()
      .from(whatsappLinks)
      .where(
        and(
          eq(whatsappLinks.pendingCodeHash, hashCode(code)),
          gt(whatsappLinks.pendingExpiresAt, new Date()),
        ),
      );
    if (!pending) {
      return fail('Código inválido o vencido. Pide uno nuevo en go-track: Perfil → WhatsApp.');
    }
    const [taken] = await this.db
      .select({ userId: whatsappLinks.userId })
      .from(whatsappLinks)
      .where(and(eq(whatsappLinks.phone, phone), isNotNull(whatsappLinks.linkedAt)));
    if (taken && taken.userId !== pending.userId) {
      return fail(
        'Este número ya está vinculado a otra cuenta. Desvincúlalo primero desde esa cuenta.',
      );
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(whatsappLinks)
        .set({ phone, linkedAt: new Date(), pendingCodeHash: null, pendingExpiresAt: null })
        .where(eq(whatsappLinks.userId, pending.userId));
      await tx
        .update(whatsappInbound)
        .set({ userId: pending.userId })
        .where(eq(whatsappInbound.messageId, messageId));
      await this.audit.record(
        {
          actorId: pending.userId,
          action: 'whatsapp.linked',
          entityType: 'user',
          entityId: pending.userId,
          after: { phone },
          ip: IP,
        },
        tx,
      );
    });
    const [user] = await this.db
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, pending.userId));
    return `✅ Listo, ${user?.name ?? ''}. Tu WhatsApp quedó vinculado a go-track.\n\n${HELP}`;
  }

  // ---------------------------------------------------------------------------
  // Comandos
  // ---------------------------------------------------------------------------

  /** Ejecuta un comando con los permisos de la persona y devuelve la respuesta. */
  async run(principal: Principal, text: string): Promise<string> {
    let m: RegExpExecArray | null;
    if (/^(ayuda|help|hola|men[uú]|\?)$/i.test(text)) return HELP;

    if (/^mis\s+tickets$/i.test(text)) return this.myTickets(principal);

    if ((m = /^ver\s+(gt-?\d+)$/i.exec(text))) return this.show(principal, code(m[1]!));

    if ((m = /^tomar\s+(gt-?\d+)$/i.exec(text))) {
      const ticket = await this.tickets.assign(principal, code(m[1]!), principal.id, IP);
      return `👍 ${ticket.code} quedó asignado a ti.`;
    }

    if ((m = /^comentar\s+(gt-?\d+)\s+([\s\S]+)$/i.exec(text))) {
      await this.tickets.addComment(principal, code(m[1]!), { body: m[2]!.trim() }, IP);
      return `💬 Comentario agregado a ${code(m[1]!)}.`;
    }

    if ((m = /^resolver\s+(gt-?\d+)(?:\s+([\s\S]+))?$/i.exec(text))) {
      const ticket = await this.tickets.transition(
        principal,
        code(m[1]!),
        'resolved',
        m[2]?.trim(),
        IP,
      );
      return `✅ ${ticket.code} quedó resuelto.`;
    }

    if (
      (m =
        /^cargar\s+(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|horas?|m|min|minutos?)\s+(gt-?\d+)\s+([\s\S]+)$/i.exec(
          text,
        ))
    ) {
      const amount = Number(m[1]!.replace(',', '.'));
      const minutes = Math.round(m[2]!.toLowerCase().startsWith('h') ? amount * 60 : amount);
      if (minutes < 1 || minutes > 1440) return 'Indica entre 1 minuto y 24 horas.';
      const ticket = await this.tickets.visible(principal, code(m[3]!));
      const date = DateTime.now()
        .setZone(await this.timezoneOf(principal.id))
        .toISODate()!;
      await this.time.create(
        principal,
        {
          projectId: ticket.projectId,
          ticketId: ticket.id,
          date,
          minutes,
          description: m[4]!.trim(),
          billable: true,
        },
        IP,
      );
      return `⏱️ Registré ${formatMinutes(minutes)} en ${code(m[3]!)} (${date}), en borrador. Envíalas a aprobar desde la app.`;
    }

    return `No entendí. ${HELP}`;
  }

  private async myTickets(principal: Principal): Promise<string> {
    const page = await this.tickets.list(principal, {
      limit: 10,
      assigneeId: principal.id,
      status: ['new', 'assigned', 'in_progress', 'waiting_customer'],
    });
    if (!page.data.length) return 'No tienes tickets abiertos. 🎉';
    const tz = await this.timezoneOf(principal.id);
    const lines = page.data.map((t) => {
      const due = t.sla?.resolution?.dueAt
        ? ` · vence ${DateTime.fromISO(t.sla.resolution.dueAt).setZone(tz).toFormat('dd/LL HH:mm')}`
        : '';
      return `• *${t.code}* ${t.priority} ${STATUS_LABEL[t.status] ?? t.status} — ${t.title}${due}`;
    });
    return `*Tus tickets abiertos*\n${lines.join('\n')}`;
  }

  private async show(principal: Principal, idOrCode: string): Promise<string> {
    const { ticket } = await this.tickets.get(principal, idOrCode);
    const tz = await this.timezoneOf(principal.id);
    const clock = ticket.sla?.resolution;
    const sla = clock
      ? `\nSLA resolución: ${clock.progress} %${clock.dueAt ? ` · vence ${DateTime.fromISO(clock.dueAt).setZone(tz).toFormat('dd/LL HH:mm')}` : ''}`
      : '';
    const url = `${this.config.APP_URL.replace(/\/$/, '')}/tickets/${ticket.code}`;
    return `*${ticket.code}* · ${ticket.priority} · ${STATUS_LABEL[ticket.status] ?? ticket.status}\n${ticket.title}${sla}\n${url}`;
  }

  private async timezoneOf(userId: string): Promise<string> {
    const [row] = await this.db
      .select({ timezone: notificationSettings.timezone })
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId));
    return row?.timezone ?? DEFAULT_TIMEZONE;
  }

  private async reply(to: string, text: string) {
    if (!this.api.enabled) return;
    try {
      await this.api.sendText(to, text);
    } catch (error) {
      this.logger.warn(`Respuesta a WhatsApp falló: ${(error as Error).message}`);
    }
  }
}

function code(value: string): string {
  return `GT-${value.replace(/\D/g, '')}`;
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, '').replace('.', ',')} h`;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Extrae los mensajes de texto (y respuestas de botones) del formato de Meta. */
export function extractMessages(payload: unknown): Inbound[] {
  const result: Inbound[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return result;
  for (const entry of entries as { changes?: { field?: string; value?: any }[] }[]) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      for (const msg of change.value?.messages ?? []) {
        const text: unknown =
          msg.type === 'text'
            ? msg.text?.body
            : msg.type === 'button'
              ? (msg.button?.payload ?? msg.button?.text)
              : msg.type === 'interactive'
                ? (msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id)
                : undefined;
        if (
          typeof msg.id === 'string' &&
          typeof msg.from === 'string' &&
          typeof text === 'string'
        ) {
          result.push({ id: msg.id, from: msg.from, text: text.slice(0, 2000) });
        }
      }
    }
  }
  return result;
}
