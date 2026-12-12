'use client';

import { Field, Input, Select, cx } from './ui';
import { TIMEZONES, WEEKDAYS } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export interface ClientDraft {
  code: string;
  name: string;
  country: string;
  timezone: string;
  businessHours: Schema<'BusinessHours'>;
}

export const EMPTY_CLIENT: ClientDraft = {
  code: '',
  name: '',
  country: 'CL',
  timezone: 'America/Santiago',
  businessHours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
};

/** Datos del cliente: identificación, zona horaria y horario laboral (base del reloj de SLA). */
export function ClientFields({
  value,
  onChange,
  editing,
}: {
  value: ClientDraft;
  onChange: (next: ClientDraft) => void;
  editing?: boolean;
}) {
  const set = <K extends keyof ClientDraft>(k: K, v: ClientDraft[K]) =>
    onChange({ ...value, [k]: v });
  const hours = value.businessHours;
  const allDay = hours.start === '00:00' && hours.end === '23:59' && hours.days.length === 7;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Field label="Código" hint={editing ? 'No se puede cambiar' : 'Corto, sin espacios'}>
          <Input
            value={value.code}
            disabled={editing}
            onChange={(e) => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
            placeholder="ANDES"
          />
        </Field>
        <Field label="Nombre" className="col-span-2">
          <Input
            value={value.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="Andes Foods S.A."
          />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="País" hint="Código ISO (CL, PE…)">
          <Input
            value={value.country}
            maxLength={2}
            onChange={(e) => set('country', e.target.value.toUpperCase())}
          />
        </Field>
        <Field label="Zona horaria" className="col-span-2">
          <Select value={value.timezone} onChange={(e) => set('timezone', e.target.value)}>
            {[...new Set([value.timezone, ...TIMEZONES])].map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-700">Horario laboral</legend>
        <p className="mb-2 text-xs text-slate-500">
          Los SLA "en horario hábil" solo corren dentro de este horario, sin contar feriados.
        </p>
        <div className="mb-2 flex flex-wrap gap-1">
          {WEEKDAYS.map(([d, label]) => {
            const on = hours.days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  set('businessHours', {
                    ...hours,
                    days: on ? hours.days.filter((x) => x !== d) : [...hours.days, d].sort(),
                  })
                }
                className={cx(
                  'size-9 rounded-lg text-sm font-medium ring-1',
                  on
                    ? 'bg-navy-900 text-white ring-navy-900'
                    : 'bg-white text-slate-600 ring-slate-300',
                )}
              >
                {label}
              </button>
            );
          })}
          <button
            type="button"
            className="ml-2 text-xs text-navy-700 underline"
            onClick={() =>
              set(
                'businessHours',
                allDay
                  ? EMPTY_CLIENT.businessHours
                  : { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' },
              )
            }
          >
            {allDay ? 'Volver a horario de oficina' : '24×7'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
          <Input
            type="time"
            aria-label="Desde"
            value={hours.start}
            onChange={(e) => set('businessHours', { ...hours, start: e.target.value })}
          />
          <Input
            type="time"
            aria-label="Hasta"
            value={hours.end}
            onChange={(e) => set('businessHours', { ...hours, end: e.target.value })}
          />
        </div>
      </fieldset>
    </div>
  );
}
