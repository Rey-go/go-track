import type { ChannelSet } from '@go-track/db';
import { DateTime } from 'luxon';
import type { Category } from './rules.js';

export const CATEGORIES: Category[] = ['tickets', 'mentions', 'sla', 'time', 'billing'];

/** Canales por defecto: push para casi todo; SLA por todos los canales; facturación por correo. */
export const DEFAULT_CHANNELS: Record<Category, ChannelSet> = {
  tickets: { push: true, email: false, teams: false, whatsapp: false },
  mentions: { push: true, email: false, teams: true, whatsapp: false },
  sla: { push: true, email: true, teams: true, whatsapp: true },
  time: { push: true, email: false, teams: false, whatsapp: false },
  billing: { push: false, email: true, teams: false, whatsapp: false },
};

export const DEFAULT_TIMEZONE = 'America/Santiago';

export function channelsFor(
  stored: Partial<Record<string, ChannelSet>> | undefined,
): Record<Category, ChannelSet> {
  return Object.fromEntries(
    CATEGORIES.map((c) => [c, { ...DEFAULT_CHANNELS[c], ...(stored?.[c] ?? {}) }]),
  ) as Record<Category, ChannelSet>;
}

/**
 * Si `now` cae en el horario de silencio, devuelve cuándo termina; si no, null.
 * El horario puede cruzar la medianoche (por ejemplo 21:00 a 08:00).
 */
export function quietUntil(
  now: Date,
  timezone: string,
  start: string | null,
  end: string | null,
): Date | null {
  if (!start || !end || start === end) return null;
  const local = DateTime.fromJSDate(now).setZone(timezone);
  if (!local.isValid) return null;
  const at = (hhmm: string, base: DateTime) => {
    const [h, m] = hhmm.split(':').map(Number);
    return base.set({ hour: h, minute: m, second: 0, millisecond: 0 });
  };
  const minutes = local.hour * 60 + local.minute;
  const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const s = toMin(start);
  const e = toMin(end);
  const inside = s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
  if (!inside) return null;
  let until = at(end, local);
  if (until <= local) until = until.plus({ days: 1 });
  return until.toJSDate();
}
