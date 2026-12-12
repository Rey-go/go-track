import { addMinutes, type Calendar, minutesBetween } from './calendar.js';

/** Estado de un reloj de SLA (primera respuesta o resolución). */
export interface ClockState {
  targetMinutes: number;
  businessHoursOnly: boolean;
  /** Minutos consumidos en tramos ya cerrados. */
  elapsedMinutes: number;
  /** Inicio del tramo en curso; null si está en pausa o terminado. */
  runningSince: Date | null;
  /** Vencimiento proyectado; null si está en pausa o terminado. */
  dueAt: Date | null;
  completedAt: Date | null;
  breached: boolean;
}

export type ClockStatus = 'running' | 'paused' | 'met' | 'breached';

export function startClock(
  now: Date,
  targetMinutes: number,
  businessHoursOnly: boolean,
  calendar: Calendar,
): ClockState {
  return {
    targetMinutes,
    businessHoursOnly,
    elapsedMinutes: 0,
    runningSince: now,
    dueAt: addMinutes(now, targetMinutes, calendar, businessHoursOnly),
    completedAt: null,
    breached: false,
  };
}

/** Minutos consumidos hasta `now`, incluido el tramo en curso. */
export function consumedMinutes(clock: ClockState, now: Date, calendar: Calendar): number {
  const current = clock.runningSince
    ? minutesBetween(clock.runningSince, now, calendar, clock.businessHoursOnly)
    : 0;
  return clock.elapsedMinutes + current;
}

export function pauseClock(clock: ClockState, now: Date, calendar: Calendar): ClockState {
  if (!clock.runningSince || clock.completedAt) return clock;
  return {
    ...clock,
    elapsedMinutes: consumedMinutes(clock, now, calendar),
    runningSince: null,
    dueAt: null,
  };
}

export function resumeClock(clock: ClockState, now: Date, calendar: Calendar): ClockState {
  if (clock.runningSince) return clock;
  const remaining = Math.max(0, clock.targetMinutes - clock.elapsedMinutes);
  return {
    ...clock,
    completedAt: null,
    breached: false,
    runningSince: now,
    dueAt: addMinutes(now, remaining, calendar, clock.businessHoursOnly),
  };
}

export function completeClock(clock: ClockState, now: Date, calendar: Calendar): ClockState {
  if (clock.completedAt) return clock;
  const elapsed = consumedMinutes(clock, now, calendar);
  return {
    ...clock,
    elapsedMinutes: elapsed,
    runningSince: null,
    dueAt: null,
    completedAt: now,
    breached: elapsed > clock.targetMinutes,
  };
}

/** Cambia la meta (por ejemplo, al cambiar la prioridad) conservando lo ya consumido. */
export function retargetClock(
  clock: ClockState,
  targetMinutes: number,
  businessHoursOnly: boolean,
  now: Date,
  calendar: Calendar,
): ClockState {
  if (clock.completedAt) return { ...clock, targetMinutes, businessHoursOnly };
  const paused = pauseClock(clock, now, calendar);
  const updated = { ...paused, targetMinutes, businessHoursOnly };
  return clock.runningSince ? resumeClock(updated, now, calendar) : updated;
}

/** Porcentaje del plazo consumido (puede superar 100). */
export function clockProgress(clock: ClockState, now: Date, calendar: Calendar): number {
  if (clock.targetMinutes <= 0) return 100;
  return Math.floor((consumedMinutes(clock, now, calendar) / clock.targetMinutes) * 100);
}

export function clockStatus(clock: ClockState, now: Date, calendar: Calendar): ClockStatus {
  if (clock.completedAt) return clock.breached ? 'breached' : 'met';
  if (consumedMinutes(clock, now, calendar) > clock.targetMinutes) return 'breached';
  return clock.runningSince ? 'running' : 'paused';
}

/** Umbrales de alerta, en % del plazo consumido. */
export const ALERT_LEVELS = [50, 75, 90, 100] as const;

/** El umbral más alto alcanzado (0 si ninguno). */
export function alertLevelFor(progress: number): number {
  return [...ALERT_LEVELS].reverse().find((level) => progress >= level) ?? 0;
}
