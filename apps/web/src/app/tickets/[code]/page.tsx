'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Clock, Lock, MessageSquare, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { use, useMemo, useState } from 'react';
import { PriorityBadge, SlaBadge, StatusBadge } from '@/components/badges';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Progress,
  Select,
  Spinner,
  Textarea,
  cx,
} from '@/components/ui';
import {
  errorMessage,
  unwrap,
  useApi,
  useMe,
  usePeople,
  usePermissions,
  useProjects,
} from '@/lib/api';
import {
  NEXT_STATUS,
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  formatDateTime,
  formatMinutes,
  parseDuration,
  timeAgo,
  todayIso,
} from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function TicketPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const api = useApi();
  const qc = useQueryClient();
  const me = useMe();
  const { can, staff } = usePermissions();
  const { byId: projects } = useProjects();
  const people = usePeople();

  const ticket = useQuery({
    queryKey: ['ticket', code],
    queryFn: () => unwrap(api.GET('/tickets/{ticketId}', { params: { path: { ticketId: code } } })),
  });
  const t = ticket.data;
  const members = useQuery({
    queryKey: ['project', t?.projectId, 'members'],
    enabled: Boolean(t),
    queryFn: () =>
      unwrap(
        api.GET('/projects/{projectId}/members', { params: { path: { projectId: t!.projectId } } }),
      ),
  });
  const nameOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members.data?.data ?? []) map.set(m.userId, m.displayName);
    return (id?: string | null) => (id ? (map.get(id) ?? people.name(id) ?? 'Usuario') : '—');
  }, [members.data, people]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ticket', code] });
    void qc.invalidateQueries({ queryKey: ['tickets'] });
  };

  const [error, setError] = useState<string | null>(null);
  const transition = useMutation({
    mutationFn: (to: Schema<'TicketStatus'>) =>
      unwrap(
        api.POST('/tickets/{ticketId}/transition', {
          params: { path: { ticketId: t!.id } },
          body: { to },
        }),
      ),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });
  const assign = useMutation({
    mutationFn: (assigneeId: string | null) =>
      unwrap(
        api.POST('/tickets/{ticketId}/assign', {
          params: { path: { ticketId: t!.id } },
          body: { assigneeId },
        }),
      ),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });
  const update = useMutation({
    mutationFn: (body: Schema<'UpdateTicketRequest'>) =>
      unwrap(api.PATCH('/tickets/{ticketId}', { params: { path: { ticketId: t!.id } }, body })),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });

  if (ticket.isLoading) return <Spinner />;
  if (ticket.error || !t) return <ErrorBox message={errorMessage(ticket.error)} />;

  const internal = staff && can('tickets:work');
  const project = projects.get(t.projectId);
  const assignable = (members.data?.data ?? []).filter((m) =>
    ['pm', 'consultant', 'support'].includes(m.role),
  );
  const nextStatuses = internal
    ? NEXT_STATUS[t.status]
    : ((
        { resolved: ['closed', 'in_progress'], closed: ['in_progress'] } as Partial<
          typeof NEXT_STATUS
        >
      )[t.status] ?? []);

  const actionsCard = nextStatuses.length > 0 && (
    <Card title="Acciones">
      <div className="flex flex-col gap-2">
        {internal && t.assigneeId !== me.data?.id && (
          <Button
            variant="accent"
            loading={assign.isPending}
            onClick={() => assign.mutate(me.data!.id)}
          >
            <UserPlus className="size-4" /> Tomar ticket
          </Button>
        )}
        {nextStatuses.map((to) => (
          <Button
            key={to}
            variant={to === 'resolved' ? 'primary' : 'secondary'}
            loading={transition.isPending && transition.variables === to}
            onClick={() => {
              setError(null);
              transition.mutate(to);
            }}
          >
            {t.status === 'closed' || (t.status === 'resolved' && to === 'in_progress')
              ? 'Reabrir'
              : to === 'closed' && t.status === 'resolved' && !internal
                ? 'Aceptar solución y cerrar'
                : `Pasar a "${STATUS_LABEL[to]}"`}
          </Button>
        ))}
      </div>
    </Card>
  );

  return (
    <>
      <Link
        href="/tickets"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-900"
      >
        <ArrowLeft className="size-4" /> Tickets
      </Link>

      <div className="mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{t.code}</span>
          <StatusBadge status={t.status} />
          <PriorityBadge priority={t.priority} />
          <Badge>{TYPE_LABEL[t.type]}</Badge>
          <SlaBadge sla={t.sla} />
        </div>
        <h1 className="mt-2 text-2xl font-semibold text-navy-900">{t.title}</h1>
        <p className="mt-1 text-sm text-slate-500">
          Abierto por {nameOf(t.requesterId)} · {timeAgo(t.createdAt)}
          {project && (
            <>
              {' '}
              ·{' '}
              <Link href={`/proyectos/${project.id}`} className="text-navy-700 hover:underline">
                {project.code} · {project.name}
              </Link>
            </>
          )}
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorBox message={error} />
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <div className="lg:hidden">{actionsCard}</div>
          <Card title="Descripción">
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
              {t.description}
            </p>
          </Card>
          <Comments ticketId={t.id} nameOf={nameOf} canInternal={can('tickets:read-internal')} />
          {internal && <History ticketId={t.id} nameOf={nameOf} />}
        </div>

        <div className="space-y-6">
          <div className="hidden lg:block">{actionsCard}</div>
          <Card title="Detalles">
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Responsable</dt>
                <dd className="mt-1">
                  {can('tickets:assign') ? (
                    <Select
                      value={t.assigneeId ?? ''}
                      onChange={(e) => assign.mutate(e.target.value || null)}
                      disabled={assign.isPending}
                      aria-label="Responsable"
                    >
                      <option value="">Sin asignar</option>
                      {assignable.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.displayName}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    nameOf(t.assigneeId)
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Prioridad</dt>
                <dd className="mt-1">
                  {internal ? (
                    <Select
                      value={t.priority}
                      onChange={(e) =>
                        update.mutate({ priority: e.target.value as Schema<'Priority'> })
                      }
                      aria-label="Prioridad"
                    >
                      {Object.entries(PRIORITY_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    PRIORITY_LABEL[t.priority]
                  )}
                </dd>
              </div>
              {t.module && (
                <div>
                  <dt className="text-xs text-slate-500">Módulo</dt>
                  <dd>{t.module}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-slate-500">Primera respuesta</dt>
                <dd>{formatDateTime(t.firstRespondedAt)}</dd>
              </div>
              {t.resolvedAt && (
                <div>
                  <dt className="text-xs text-slate-500">Resuelto</dt>
                  <dd>{formatDateTime(t.resolvedAt)}</dd>
                </div>
              )}
            </dl>
          </Card>

          <SlaCard sla={t.sla} />
          {can('time:log') && internal && <LogTime ticket={t} />}
        </div>
      </div>
    </>
  );
}

function SlaCard({ sla }: { sla: Schema<'TicketSla'> }) {
  const clocks = [
    ['Primera respuesta', sla.firstResponse],
    ['Resolución', sla.resolution],
  ] as const;
  if (!sla.firstResponse && !sla.resolution) return null;
  return (
    <Card title="SLA">
      <div className="space-y-4">
        {clocks.map(([label, clock]) =>
          clock ? (
            <div key={label}>
              <div className="mb-1 flex items-center justify-between text-sm">
                <span className="font-medium text-slate-700">{label}</span>
                <span className="text-xs text-slate-500">
                  {clock.status === 'met'
                    ? 'Cumplido'
                    : clock.status === 'breached'
                      ? 'Vencido'
                      : clock.status === 'paused'
                        ? 'En pausa'
                        : `Quedan ${formatMinutes(Math.max(0, clock.targetMinutes - clock.consumedMinutes))}`}
                </span>
              </div>
              <Progress
                value={clock.progress}
                tone={
                  clock.status === 'met'
                    ? 'green'
                    : clock.status === 'breached' || clock.progress >= 90
                      ? 'red'
                      : clock.progress >= 75
                        ? 'amber'
                        : 'navy'
                }
              />
              <p className="mt-1 text-xs text-slate-500">
                Meta {formatMinutes(clock.targetMinutes)}
                {clock.businessHoursOnly ? ' hábiles' : ''}
                {clock.dueAt && clock.status === 'running'
                  ? ` · vence ${formatDateTime(clock.dueAt)}`
                  : ''}
              </p>
            </div>
          ) : null,
        )}
      </div>
    </Card>
  );
}

function Comments({
  ticketId,
  nameOf,
  canInternal,
}: {
  ticketId: string;
  nameOf: (id?: string | null) => string;
  canInternal: boolean;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const comments = useQuery({
    queryKey: ['ticket', ticketId, 'comments'],
    queryFn: () =>
      unwrap(api.GET('/tickets/{ticketId}/comments', { params: { path: { ticketId } } })),
  });
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/tickets/{ticketId}/comments', {
          params: { path: { ticketId } },
          body: { body: body.trim(), visibility: internal ? 'internal' : 'public' },
        }),
      ),
    onSuccess: () => {
      setBody('');
      void qc.invalidateQueries({ queryKey: ['ticket'] });
    },
  });

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <MessageSquare className="size-4" /> Conversación
        </span>
      }
    >
      {comments.isLoading ? (
        <Spinner />
      ) : (
        <ol className="space-y-4">
          {(comments.data?.data ?? []).map((c) => (
            <li
              key={c.id}
              className={cx(
                'rounded-lg p-3',
                c.visibility === 'internal' ? 'bg-amber-50 ring-1 ring-amber-200' : 'bg-slate-50',
              )}
            >
              <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                <span className="font-medium text-slate-800">{nameOf(c.authorId)}</span>
                <span>{timeAgo(c.createdAt)}</span>
                {c.visibility === 'internal' && (
                  <Badge tone="amber">
                    <Lock className="size-3" /> Interno
                  </Badge>
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm text-slate-700">{c.body}</p>
            </li>
          ))}
          {comments.data?.data.length === 0 && (
            <p className="text-sm text-slate-500">Aún no hay comentarios.</p>
          )}
        </ol>
      )}
      <form
        className="mt-4 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) add.mutate();
        }}
      >
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Escribe un comentario. Menciona con @correo para avisar a alguien."
          aria-label="Comentario"
        />
        {add.error && <ErrorBox message={errorMessage(add.error)} />}
        <div className="flex items-center justify-between gap-2">
          {canInternal ? (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
                className="size-4 accent-amber-500"
              />
              Nota interna (el cliente no la ve)
            </label>
          ) : (
            <span />
          )}
          <Button type="submit" loading={add.isPending} disabled={!body.trim()}>
            Comentar
          </Button>
        </div>
      </form>
    </Card>
  );
}

const ACTION_LABEL: Record<string, string> = {
  'ticket.created': 'creó el ticket',
  'ticket.updated': 'editó el ticket',
  'ticket.priority_changed': 'cambió la prioridad',
  'ticket.assigned': 'cambió el responsable',
  'ticket.status_changed': 'cambió el estado',
  'ticket.reopened': 'reabrió el ticket',
  'ticket.commented': 'comentó',
};

function History({
  ticketId,
  nameOf,
}: {
  ticketId: string;
  nameOf: (id?: string | null) => string;
}) {
  const api = useApi();
  const history = useQuery({
    queryKey: ['ticket', ticketId, 'history'],
    queryFn: () =>
      unwrap(api.GET('/tickets/{ticketId}/history', { params: { path: { ticketId } } })),
  });
  const items = history.data?.data ?? [];
  if (items.length === 0) return null;
  return (
    <Card title="Historial">
      <ol className="space-y-2 text-sm">
        {items.map((h) => {
          const status = (h.after as { status?: Schema<'TicketStatus'> } | null)?.status;
          return (
            <li key={h.id} className="flex gap-2 text-slate-600">
              <span className="w-28 shrink-0 text-xs text-slate-400">
                {formatDateTime(h.occurredAt)}
              </span>
              <span>
                <span className="font-medium text-slate-800">
                  {h.actorId ? nameOf(h.actorId) : 'Sistema'}
                </span>{' '}
                {ACTION_LABEL[h.action] ?? h.action}
                {h.action === 'ticket.status_changed' && status && <> a “{STATUS_LABEL[status]}”</>}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function LogTime({ ticket }: { ticket: Schema<'Ticket'> }) {
  const api = useApi();
  const qc = useQueryClient();
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayIso());
  const [done, setDone] = useState<string | null>(null);
  const minutes = parseDuration(duration);
  const log = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/time-entries', {
          body: {
            projectId: ticket.projectId,
            ticketId: ticket.id,
            date,
            minutes: minutes!,
            description: description.trim() || ticket.title,
            billable: true,
          },
        }),
      ),
    onSuccess: (entry) => {
      setDone(`Cargadas ${formatMinutes(entry.minutes)} (borrador).`);
      setDuration('');
      setDescription('');
      void qc.invalidateQueries({ queryKey: ['time-entries'] });
    },
  });
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Clock className="size-4" /> Cargar horas
        </span>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (minutes) log.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <Field label="Duración" hint="1h30, 45m, 2">
            <Input
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="1h30"
            />
          </Field>
          <Field label="Fecha">
            <Input
              type="date"
              value={date}
              max={todayIso()}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Qué hiciste">
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={ticket.title}
          />
        </Field>
        {log.error && <ErrorBox message={errorMessage(log.error)} />}
        {done && <p className="text-sm text-emerald-700">{done}</p>}
        <Button type="submit" className="w-full" loading={log.isPending} disabled={!minutes}>
          Cargar {minutes ? formatMinutes(minutes) : ''}
        </Button>
      </form>
    </Card>
  );
}
