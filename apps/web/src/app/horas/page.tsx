'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Send, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { TimeStatusBadge } from '@/components/badges';
import {
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Stat,
  cx,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, useProjects } from '@/lib/api';
import {
  addDays,
  formatDate,
  formatMinutes,
  parseDuration,
  todayIso,
  weekStart,
} from '@/lib/format';

const DAY = new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'short' });

export default function MyHours() {
  const api = useApi();
  const qc = useQueryClient();
  const { projects, byId } = useProjects();
  const [from, setFrom] = useState(() => weekStart(todayIso()));
  const to = addDays(from, 6);
  const entries = useQuery({
    queryKey: ['time-entries', 'week', from],
    queryFn: () =>
      unwrap(api.GET('/time-entries', { params: { query: { from, to, limit: 100 } } })),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['time-entries'] });

  const [form, setForm] = useState({
    projectId: '',
    date: todayIso(),
    duration: '',
    description: '',
    billable: true,
  });
  const minutes = parseDuration(form.duration);
  const active = projects.filter((p) => p.status === 'active' || p.status === 'planned');
  const projectId = form.projectId || (active.length === 1 ? active[0]!.id : '');

  const add = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/time-entries', {
          body: {
            projectId,
            date: form.date,
            minutes: minutes!,
            description: form.description.trim(),
            billable: form.billable,
          },
        }),
      ),
    onSuccess: () => {
      setForm((f) => ({ ...f, duration: '', description: '' }));
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/time-entries/{timeEntryId}', { params: { path: { timeEntryId: id } } })),
    onSuccess: refresh,
  });
  const submit = useMutation({
    mutationFn: () => unwrap(api.POST('/time-entries/submit', { body: { from, to } })),
    onSuccess: refresh,
  });

  const rows = entries.data?.data ?? [];
  const total = rows.reduce((s, e) => s + e.minutes, 0);
  const billable = rows.filter((e) => e.billable).reduce((s, e) => s + e.minutes, 0);
  const drafts = rows.filter((e) => e.status === 'draft' || e.status === 'rejected').length;
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));

  return (
    <>
      <PageHeader
        title="Mis horas"
        subtitle="Carga lo que hiciste y envía la semana para aprobación."
        actions={
          <Button
            variant="accent"
            disabled={drafts === 0}
            loading={submit.isPending}
            onClick={() => submit.mutate()}
          >
            <Send className="size-4" /> Enviar semana{drafts ? ` (${drafts})` : ''}
          </Button>
        }
      />

      <div className="mb-4 flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setFrom(addDays(from, -7))}
          aria-label="Semana anterior"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <span className="min-w-48 text-center text-sm font-medium text-slate-700">
          {formatDate(from)} – {formatDate(to)}
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setFrom(addDays(from, 7))}
          aria-label="Semana siguiente"
        >
          <ChevronRight className="size-4" />
        </Button>
        {from !== weekStart(todayIso()) && (
          <Button variant="ghost" size="sm" onClick={() => setFrom(weekStart(todayIso()))}>
            Hoy
          </Button>
        )}
      </div>

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Total" value={formatMinutes(total)} />
        <Stat label="Facturables" value={formatMinutes(billable)} />
        <Stat label="Sin enviar" value={drafts} tone={drafts ? 'amber' : 'green'} />
      </div>
      {submit.error && <ErrorBox message={errorMessage(submit.error)} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[22rem_1fr]">
        <Card title="Cargar horas">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (minutes && projectId) add.mutate();
            }}
          >
            <Field label="Proyecto">
              <Select
                required
                value={projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              >
                <option value="">Elige un proyecto</option>
                {active.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Fecha">
                <Input
                  type="date"
                  value={form.date}
                  max={todayIso()}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                />
              </Field>
              <Field label="Duración" hint="1h30, 45m, 2">
                <Input
                  value={form.duration}
                  onChange={(e) => setForm({ ...form, duration: e.target.value })}
                  placeholder="1h30"
                />
              </Field>
            </div>
            <Field label="Qué hiciste">
              <Input
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Taller de diseño S&OP"
              />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                className="size-4 accent-amber-500"
                checked={form.billable}
                onChange={(e) => setForm({ ...form, billable: e.target.checked })}
              />
              Facturable al cliente
            </label>
            {add.error && <ErrorBox message={errorMessage(add.error)} />}
            <Button
              type="submit"
              className="w-full"
              loading={add.isPending}
              disabled={!minutes || !projectId || !form.description.trim()}
            >
              Cargar {minutes ? formatMinutes(minutes) : ''}
            </Button>
            <p className="text-xs text-slate-500">
              Para cargar horas a un ticket, hazlo desde el ticket o por WhatsApp:{' '}
              <code>cargar 2h GT-1042 revisión</code>.
            </p>
          </form>
        </Card>

        <Card title="Semana">
          {entries.isLoading ? (
            <Spinner />
          ) : rows.length === 0 ? (
            <Empty title="Sin horas esta semana" />
          ) : (
            <div className="-mx-4 -my-4 divide-y divide-slate-100">
              {days.map((day) => {
                const list = rows.filter((e) => e.date === day);
                if (list.length === 0) return null;
                const sum = list.reduce((s, e) => s + e.minutes, 0);
                return (
                  <div key={day}>
                    <div className="flex items-center justify-between bg-slate-50 px-4 py-1.5 text-xs font-medium text-slate-600">
                      <span className="first-letter:uppercase">
                        {DAY.format(new Date(`${day}T12:00:00`))}
                      </span>
                      <span>{formatMinutes(sum)}</span>
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {list.map((e) => (
                        <li key={e.id} className="flex items-start gap-3 px-4 py-2.5">
                          <div className="w-16 shrink-0 text-sm font-semibold tabular-nums text-navy-900">
                            {formatMinutes(e.minutes)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-slate-800">{e.description}</p>
                            <p className="text-xs text-slate-500">
                              {byId.get(e.projectId)?.code ?? 'Proyecto'}
                              {e.ticketId && <> · ticket</>}
                              {!e.billable && <> · no facturable</>}
                            </p>
                            {e.status === 'rejected' && e.rejectionReason && (
                              <p className="mt-1 text-xs text-red-600">
                                Rechazada: {e.rejectionReason}
                              </p>
                            )}
                          </div>
                          <TimeStatusBadge status={e.status} />
                          {(e.status === 'draft' || e.status === 'rejected') && (
                            <button
                              onClick={() => remove.mutate(e.id)}
                              className={cx(
                                'rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600',
                              )}
                              aria-label="Eliminar"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
      <p className="mt-6 text-sm text-slate-500">
        ¿Apruebas horas de tu equipo? Ve a{' '}
        <Link href="/horas/aprobar" className="text-navy-700 underline">
          Aprobar horas
        </Link>
        .
      </p>
    </>
  );
}
