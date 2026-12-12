import { DateTime } from 'luxon';

/** Calendario laboral de un cliente. */
export interface Calendar {
  /** Zona horaria IANA, por ejemplo America/Santiago. */
  timezone: string;
  /** Días laborales ISO: 1 = lunes … 7 = domingo. */
  days: number[];
  /** Inicio y fin de la jornada en hora local, "HH:mm". */
  start: string;
  end: string;
  /** Feriados en formato YYYY-MM-DD. */
  holidays: ReadonlySet<string> | readonly string[];
}

/** Horario por defecto: lunes a viernes, 09:00 a 18:00. */
export const DEFAULT_BUSINESS_HOURS = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };

const MAX_DAYS = 3 * 366;
const MINUTE = 60_000;

export function isValidTimezone(zone: string): boolean {
  return DateTime.now().setZone(zone).isValid;
}

export function isValidTime(value: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return !!match && Number(match[1]) < 24 && Number(match[2]) < 60;
}

function holidaySet(calendar: Calendar): ReadonlySet<string> {
  return calendar.holidays instanceof Set ? calendar.holidays : new Set(calendar.holidays);
}

function parseTime(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(':').map(Number);
  return { hour: hour ?? 0, minute: minute ?? 0 };
}

/** Ventana laboral [inicio, fin) del día local, o null si el día no es laboral. */
function windowOf(
  day: DateTime,
  calendar: Calendar,
  holidays: ReadonlySet<string>,
): { start: number; end: number } | null {
  if (!calendar.days.includes(day.weekday)) return null;
  if (holidays.has(day.toISODate()!)) return null;
  const start = day.set({ ...parseTime(calendar.start), second: 0, millisecond: 0 });
  const end = day.set({ ...parseTime(calendar.end), second: 0, millisecond: 0 });
  if (end <= start) return null;
  return { start: start.toMillis(), end: end.toMillis() };
}

/** Minutos laborales entre dos instantes (0 si `to` es anterior a `from`). */
export function businessMinutesBetween(from: Date, to: Date, calendar: Calendar): number {
  if (to <= from) return 0;
  const holidays = holidaySet(calendar);
  let day = DateTime.fromJSDate(from, { zone: calendar.timezone }).startOf('day');
  const last = DateTime.fromJSDate(to, { zone: calendar.timezone }).startOf('day');
  let total = 0;
  for (let i = 0; i <= MAX_DAYS && day <= last; i++, day = day.plus({ days: 1 })) {
    const window = windowOf(day, calendar, holidays);
    if (!window) continue;
    const start = Math.max(window.start, from.getTime());
    const end = Math.min(window.end, to.getTime());
    if (end > start) total += end - start;
  }
  return Math.floor(total / MINUTE);
}

/** Instante en que se cumplen `minutes` minutos laborales contados desde `from`. */
export function addBusinessMinutes(from: Date, minutes: number, calendar: Calendar): Date {
  const holidays = holidaySet(calendar);
  let remaining = Math.max(0, minutes) * MINUTE;
  let day = DateTime.fromJSDate(from, { zone: calendar.timezone }).startOf('day');
  for (let i = 0; i <= MAX_DAYS; i++, day = day.plus({ days: 1 })) {
    const window = windowOf(day, calendar, holidays);
    if (!window) continue;
    const start = Math.max(window.start, from.getTime());
    if (start >= window.end) continue;
    const available = window.end - start;
    if (remaining <= available) return new Date(start + remaining);
    remaining -= available;
  }
  throw new Error('El calendario no tiene días laborales suficientes para calcular el vencimiento');
}

/** Minutos entre dos instantes según el modo del SLA: laboral o 24x7. */
export function minutesBetween(
  from: Date,
  to: Date,
  calendar: Calendar,
  businessHoursOnly: boolean,
) {
  if (!businessHoursOnly) return Math.max(0, Math.floor((to.getTime() - from.getTime()) / MINUTE));
  return businessMinutesBetween(from, to, calendar);
}

export function addMinutes(
  from: Date,
  minutes: number,
  calendar: Calendar,
  businessHoursOnly: boolean,
) {
  if (!businessHoursOnly) return new Date(from.getTime() + Math.max(0, minutes) * MINUTE);
  return addBusinessMinutes(from, minutes, calendar);
}
