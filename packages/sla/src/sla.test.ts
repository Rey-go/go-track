import { describe, expect, it } from 'vitest';
import {
  addBusinessMinutes,
  alertLevelFor,
  businessMinutesBetween,
  type Calendar,
  clockProgress,
  clockStatus,
  completeClock,
  pauseClock,
  resumeClock,
  retargetClock,
  startClock,
} from './index.js';

// Santiago en diciembre: UTC-3. 09:00 local = 12:00Z. El 7 de diciembre de 2026 es lunes.
const cal: Calendar = {
  timezone: 'America/Santiago',
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '18:00',
  holidays: ['2026-12-08'],
};
const at = (iso: string) => new Date(iso);

describe('calendario laboral', () => {
  it('cuenta solo minutos dentro de la jornada', () => {
    expect(
      businessMinutesBetween(at('2026-12-07T12:00:00Z'), at('2026-12-07T13:30:00Z'), cal),
    ).toBe(90);
    // Antes de la jornada no cuenta.
    expect(
      businessMinutesBetween(at('2026-12-07T10:00:00Z'), at('2026-12-07T12:30:00Z'), cal),
    ).toBe(30);
  });

  it('salta feriados y fines de semana', () => {
    // Lunes 17:00 local → miércoles 10:00 local: 1 h lunes + (martes feriado) + 1 h miércoles.
    expect(
      businessMinutesBetween(at('2026-12-07T20:00:00Z'), at('2026-12-09T13:00:00Z'), cal),
    ).toBe(120);
    // Viernes 17:00 → lunes 10:00: 1 h + 1 h.
    expect(
      businessMinutesBetween(at('2026-12-11T20:00:00Z'), at('2026-12-14T13:00:00Z'), cal),
    ).toBe(120);
  });

  it('calcula el vencimiento saltando la noche, el feriado y el fin de semana', () => {
    // Lunes 17:00 local + 4 h laborales: 1 h lunes, martes feriado, 3 h miércoles → 12:00 local.
    expect(addBusinessMinutes(at('2026-12-07T20:00:00Z'), 240, cal).toISOString()).toBe(
      '2026-12-09T15:00:00.000Z',
    );
    // Creado el sábado: empieza a correr el lunes a las 09:00.
    expect(addBusinessMinutes(at('2026-12-12T15:00:00Z'), 60, cal).toISOString()).toBe(
      '2026-12-14T13:00:00.000Z',
    );
  });

  it('suma y resta son consistentes', () => {
    const from = at('2026-12-10T19:13:00Z');
    const due = addBusinessMinutes(from, 1000, cal);
    expect(businessMinutesBetween(from, due, cal)).toBe(1000);
  });
});

describe('reloj de SLA', () => {
  it('pausa y reanuda sin perder lo consumido', () => {
    let clock = startClock(at('2026-12-07T12:00:00Z'), 240, true, cal); // vence lunes 13:00 local
    expect(clock.dueAt?.toISOString()).toBe('2026-12-07T16:00:00.000Z');

    clock = pauseClock(clock, at('2026-12-07T13:00:00Z'), cal); // consumió 60
    expect(clock.elapsedMinutes).toBe(60);
    expect(clockStatus(clock, at('2026-12-07T20:00:00Z'), cal)).toBe('paused');

    // Reanuda el lunes 16:00 local; quedan 180: 2 h el lunes + 1 h el miércoles (martes feriado).
    clock = resumeClock(clock, at('2026-12-07T19:00:00Z'), cal);
    expect(clock.dueAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z');
    expect(clockProgress(clock, at('2026-12-07T20:00:00Z'), cal)).toBe(50);

    clock = completeClock(clock, at('2026-12-09T12:30:00Z'), cal); // miércoles 09:30 local
    expect(clock.elapsedMinutes).toBe(210);
    expect(clockStatus(clock, at('2026-12-09T12:30:00Z'), cal)).toBe('met');
  });

  it('marca incumplido si se resuelve tarde', () => {
    const clock = completeClock(
      startClock(at('2026-12-07T12:00:00Z'), 60, true, cal),
      at('2026-12-07T14:00:00Z'),
      cal,
    );
    expect(clock.breached).toBe(true);
    expect(clockStatus(clock, at('2026-12-07T14:00:00Z'), cal)).toBe('breached');
  });

  it('en modo 24x7 cuenta las horas fuera de jornada', () => {
    const clock = startClock(at('2026-12-12T03:00:00Z'), 240, false, cal); // sábado de madrugada
    expect(clock.dueAt?.toISOString()).toBe('2026-12-12T07:00:00.000Z');
  });

  it('al cambiar la prioridad conserva lo consumido', () => {
    let clock = startClock(at('2026-12-07T12:00:00Z'), 480, true, cal);
    clock = retargetClock(clock, 120, true, at('2026-12-07T13:00:00Z'), cal); // consumió 60, quedan 60
    expect(clock.dueAt?.toISOString()).toBe('2026-12-07T14:00:00.000Z');
  });

  it('umbrales de alerta', () => {
    expect(alertLevelFor(10)).toBe(0);
    expect(alertLevelFor(76)).toBe(75);
    expect(alertLevelFor(130)).toBe(100);
  });
});
