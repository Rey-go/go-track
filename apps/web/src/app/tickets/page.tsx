'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { Plus, Search, Ticket } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { PriorityBadge, SlaBadge, StatusBadge } from '@/components/badges';
import {
  Button,
  ButtonLink,
  Card,
  Empty,
  ErrorBox,
  Input,
  PageHeader,
  Select,
  Spinner,
  cx,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, usePeople, usePermissions, useProjects } from '@/lib/api';
import { PRIORITY_LABEL, TYPE_LABEL, timeAgo } from '@/lib/format';
import type { paths, Schema } from '@go-track/sdk';

type TicketQuery = NonNullable<paths['/tickets']['get']['parameters']['query']>;

const OPEN: Schema<'TicketStatus'>[] = ['new', 'assigned', 'in_progress', 'waiting_customer'];

const VIEWS = [
  { key: 'open', label: 'Abiertos' },
  { key: 'mine', label: 'Míos' },
  { key: 'unassigned', label: 'Sin asignar' },
  { key: 'risk', label: 'SLA en riesgo' },
  { key: 'done', label: 'Resueltos' },
  { key: 'all', label: 'Todos' },
] as const;
type View = (typeof VIEWS)[number]['key'];

export default function TicketsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Tickets />
    </Suspense>
  );
}

function Tickets() {
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();
  const { can, staff } = usePermissions();
  const { projects, byId: projectById } = useProjects();
  const { name } = usePeople();
  const internal = staff && can('tickets:work');

  const initialView: View = params.get('mine') ? 'mine' : params.get('riesgo') ? 'risk' : 'open';
  const [view, setView] = useState<View>(initialView);
  const [projectId, setProjectId] = useState(params.get('proyecto') ?? '');
  const [priority, setPriority] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const query: TicketQuery = {
    limit: 30,
    ...(projectId ? { projectId } : {}),
    ...(priority ? { priority: priority as Schema<'Priority'> } : {}),
    ...(q ? { q } : {}),
    ...(view === 'open' ? { status: OPEN } : {}),
    ...(view === 'mine'
      ? internal
        ? { assigneeId: 'me', status: OPEN }
        : { requesterId: 'me' }
      : {}),
    ...(view === 'unassigned' ? { assigneeId: 'none', status: OPEN } : {}),
    ...(view === 'risk' ? { slaAtRisk: true, status: OPEN } : {}),
    ...(view === 'done' ? { status: ['resolved', 'closed'] as Schema<'TicketStatus'>[] } : {}),
  };

  const tickets = useInfiniteQuery({
    queryKey: ['tickets', 'list', query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(api.GET('/tickets', { params: { query: { ...query, cursor: pageParam } } })),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = tickets.data?.pages.flatMap((p) => p.data) ?? [];
  const views = VIEWS.filter((v) => internal || (v.key !== 'unassigned' && v.key !== 'risk'));

  return (
    <>
      <PageHeader
        title="Tickets"
        actions={
          can('tickets:create') && (
            <ButtonLink href="/tickets/nuevo" variant="accent">
              <Plus className="size-4" /> Nuevo ticket
            </ButtonLink>
          )
        }
      />

      <div className="mb-4 flex gap-1 overflow-x-auto pb-1" role="tablist">
        {views.map((v) => (
          <button
            key={v.key}
            role="tab"
            aria-selected={view === v.key}
            onClick={() => setView(v.key)}
            className={cx(
              'whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium',
              view === v.key
                ? 'bg-navy-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50',
            )}
          >
            {v.label}
          </button>
        ))}
      </div>

      <Card>
        <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_14rem_11rem]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Buscar por título o código (GT-1042)"
              className="pl-9"
              aria-label="Buscar"
            />
          </div>
          <Select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Proyecto"
          >
            <option value="">Todos los proyectos</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </Select>
          <Select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            aria-label="Prioridad"
          >
            <option value="">Toda prioridad</option>
            {Object.entries(PRIORITY_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </div>

        {tickets.error && <ErrorBox message={errorMessage(tickets.error)} />}
        {tickets.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Ticket className="size-10" />} title="No hay tickets con estos filtros" />
        ) : (
          <ul className="-mx-4 divide-y divide-slate-100 border-t border-slate-100">
            {rows.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => router.push(`/tickets/${t.code}`)}
                  className="grid w-full grid-cols-[auto_1fr_auto] items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 md:grid-cols-[auto_1fr_9rem_9rem_8rem]"
                >
                  <PriorityBadge priority={t.priority} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">{t.title}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      <span className="font-mono">{t.code}</span> · {TYPE_LABEL[t.type]} ·{' '}
                      {projectById.get(t.projectId)?.name ?? 'Proyecto'} · {timeAgo(t.createdAt)}
                    </p>
                  </div>
                  <div className="hidden truncate text-sm text-slate-600 md:block">
                    {t.assigneeId ? (
                      (name(t.assigneeId) ?? 'Asignado')
                    ) : (
                      <span className="text-slate-400">Sin asignar</span>
                    )}
                  </div>
                  <div className="hidden md:block">
                    <SlaBadge sla={t.sla} />
                  </div>
                  <div className="text-right">
                    <StatusBadge status={t.status} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
        {tickets.hasNextPage && (
          <div className="mt-4 text-center">
            <Button
              variant="secondary"
              loading={tickets.isFetchingNextPage}
              onClick={() => void tickets.fetchNextPage()}
            >
              Cargar más
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
