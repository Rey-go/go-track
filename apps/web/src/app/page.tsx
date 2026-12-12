'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Clock, Plus, Ticket } from 'lucide-react';
import Link from 'next/link';
import { PriorityBadge, SlaBadge, StatusBadge } from '@/components/badges';
import { ButtonLink, Card, Empty, PageHeader, Spinner, Stat } from '@/components/ui';
import { unwrap, useApi, useMe, usePermissions, useProjects } from '@/lib/api';
import { formatMinutes, todayIso, weekStart } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

const OPEN: Schema<'TicketStatus'>[] = ['new', 'assigned', 'in_progress', 'waiting_customer'];

export default function Dashboard() {
  const api = useApi();
  const me = useMe();
  const { can, staff } = usePermissions();
  const { byId: projects } = useProjects();
  const internal = staff && can('tickets:work');

  const mine = useQuery({
    queryKey: ['tickets', 'dashboard', internal ? 'assignee' : 'requester'],
    enabled: can('tickets:read'),
    queryFn: () =>
      unwrap(
        api.GET('/tickets', {
          params: {
            query: internal
              ? { assigneeId: 'me', status: OPEN, limit: 8 }
              : { requesterId: 'me', status: OPEN, limit: 8 },
          },
        }),
      ),
  });
  const atRisk = useQuery({
    queryKey: ['tickets', 'dashboard', 'at-risk'],
    enabled: internal,
    queryFn: () =>
      unwrap(
        api.GET('/tickets', { params: { query: { slaAtRisk: true, status: OPEN, limit: 8 } } }),
      ),
  });
  const from = weekStart(todayIso());
  const week = useQuery({
    queryKey: ['time-entries', 'week', from],
    enabled: can('time:log'),
    queryFn: () => unwrap(api.GET('/time-entries', { params: { query: { from, limit: 100 } } })),
  });
  const weekMinutes = (week.data?.data ?? []).reduce((sum, e) => sum + e.minutes, 0);
  const drafts = (week.data?.data ?? []).filter((e) => e.status === 'draft').length;

  const firstName = me.data?.displayName.split(' ')[0];

  return (
    <>
      <PageHeader
        title={firstName ? `Hola, ${firstName}` : 'Inicio'}
        subtitle={new Intl.DateTimeFormat('es-CL', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        }).format(new Date())}
        actions={
          <>
            {can('tickets:create') && (
              <ButtonLink href="/tickets/nuevo" variant="accent">
                <Plus className="size-4" /> Nuevo ticket
              </ButtonLink>
            )}
            {can('time:log') && (
              <ButtonLink href="/horas" variant="secondary">
                <Clock className="size-4" /> Cargar horas
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={internal ? 'Asignados a mí' : 'Mis tickets abiertos'}
          value={mine.data?.data.length ?? '—'}
        />
        {internal && (
          <Stat
            label="SLA en riesgo"
            value={atRisk.data?.data.length ?? '—'}
            tone={(atRisk.data?.data.length ?? 0) > 0 ? 'red' : 'green'}
          />
        )}
        {can('time:log') && (
          <Stat label="Horas esta semana" value={week.data ? formatMinutes(weekMinutes) : '—'} />
        )}
        {can('time:log') && (
          <Stat
            label="Horas sin enviar"
            value={week.data ? drafts : '—'}
            tone={drafts > 0 ? 'amber' : undefined}
            hint={drafts > 0 ? 'Envíalas para aprobación' : undefined}
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card
          title={internal ? 'Mis tickets' : 'Tickets que abrí'}
          action={
            <Link
              href={internal ? '/tickets?mine=1' : '/tickets'}
              className="flex items-center gap-1 text-sm text-navy-700 hover:underline"
            >
              Ver todos <ArrowRight className="size-4" />
            </Link>
          }
        >
          <TicketList query={mine} projects={projects} empty="No tienes tickets abiertos. 🎉" />
        </Card>
        {internal && (
          <Card
            title={
              <span className="flex items-center gap-2">
                <AlertTriangle className="size-4 text-red-500" /> SLA en riesgo
              </span>
            }
            action={
              <Link
                href="/tickets?riesgo=1"
                className="flex items-center gap-1 text-sm text-navy-700 hover:underline"
              >
                Ver todos <ArrowRight className="size-4" />
              </Link>
            }
          >
            <TicketList
              query={atRisk}
              projects={projects}
              empty="Ningún ticket con el SLA en riesgo."
            />
          </Card>
        )}
      </div>
    </>
  );
}

function TicketList({
  query,
  projects,
  empty,
}: {
  query: { data?: Schema<'TicketPage'>; isLoading: boolean };
  projects: Map<string, Schema<'Project'>>;
  empty: string;
}) {
  if (query.isLoading) return <Spinner />;
  const tickets = query.data?.data ?? [];
  if (tickets.length === 0) return <Empty icon={<Ticket className="size-10" />} title={empty} />;
  return (
    <ul className="-mx-4 -my-4 divide-y divide-slate-100">
      {tickets.map((t) => (
        <li key={t.id}>
          <Link
            href={`/tickets/${t.code}`}
            className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50"
          >
            <PriorityBadge priority={t.priority} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-900">{t.title}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {t.code} · {projects.get(t.projectId)?.name ?? 'Proyecto'}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <StatusBadge status={t.status} />
              <SlaBadge sla={t.sla} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
