'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Flag, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  HealthDot,
  InvoiceStatusBadge,
  MilestoneStatusBadge,
  PriorityBadge,
  ProjectStatusBadge,
  SlaBadge,
  StatusBadge,
  TaskStatusBadge,
} from './badges';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  Progress,
  Select,
  Spinner,
  Stat,
  Table,
  cx,
} from './ui';
import { EditProjectDialog, PlanDialog, RatesEditor, TeamDialog } from './project-admin';
import { errorMessage, unwrap, useApi, useMe, usePeople, usePermissions } from '@/lib/api';
import { TASK_STATUS_LABEL, formatDate, formatMinutes, formatMoney, todayIso } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

type Tab = 'resumen' | 'tickets' | 'equipo' | 'facturacion';

const DELIVERABLE_LABEL: Record<Schema<'DeliverableStatus'>, string> = {
  pending: 'Entregable pendiente',
  in_review: 'En revisión',
  approved: 'Aprobado',
  rejected: 'Rechazado',
};

const MEMBER_ROLE: Record<Schema<'MemberRole'>, string> = {
  pm: 'Project Manager',
  consultant: 'Consultor',
  support: 'Soporte',
  client: 'Cliente',
  observer: 'Observador',
};

export function ProjectView({ id, initialTab = 'resumen' }: { id: string; initialTab?: Tab }) {
  const api = useApi();
  const { can } = usePermissions();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editing, setEditing] = useState(false);
  const project = useQuery({
    queryKey: ['project', id],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}', { params: { path: { projectId: id } } })),
  });

  if (project.isLoading) return <Spinner />;
  if (project.error || !project.data) return <ErrorBox message={errorMessage(project.error)} />;
  const p = project.data;

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'resumen', label: 'Resumen', show: true },
    { key: 'tickets', label: 'Tickets', show: can('tickets:read') },
    { key: 'equipo', label: 'Equipo', show: true },
    { key: 'facturacion', label: 'Facturación', show: can('billing:read') },
  ];

  return (
    <>
      <Link
        href="/proyectos"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-900"
      >
        <ArrowLeft className="size-4" /> Proyectos
      </Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm text-slate-500">{p.code}</span>
            <ProjectStatusBadge status={p.status} />
            <HealthDot health={p.health} />
          </div>
          <h1 className="mt-1 text-2xl font-semibold text-navy-900">{p.name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {formatDate(p.startDate)} → {formatDate(p.endDate)}
            {p.healthNote && <> · {p.healthNote}</>}
          </p>
        </div>
        <div className="flex gap-2">
          {can('projects:manage', 'project') && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" /> Editar
            </Button>
          )}
          {can('tickets:create') && (
            <ButtonLink href="/tickets/nuevo" variant="accent">
              <Plus className="size-4" /> Nuevo ticket
            </ButtonLink>
          )}
        </div>
      </div>
      {editing && <EditProjectDialog project={p} onClose={() => setEditing(false)} />}

      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cx(
                '-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium',
                tab === t.key
                  ? 'border-amber-500 text-navy-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800',
              )}
            >
              {t.label}
            </button>
          ))}
      </div>

      {tab === 'resumen' && <Overview projectId={id} />}
      {tab === 'tickets' && <ProjectTickets projectId={id} />}
      {tab === 'equipo' && <Team projectId={id} />}
      {tab === 'facturacion' && <Billing projectId={id} />}
    </>
  );
}

function Overview({ projectId }: { projectId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const { name } = usePeople();
  const me = useMe();
  const [planning, setPlanning] = useState(false);
  const manager = can('projects:manage', 'project');
  const members = useQuery({
    queryKey: ['project', projectId, 'members'],
    enabled: manager,
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/members', { params: { path: { projectId } } })),
  });
  const summary = useQuery({
    queryKey: ['project', projectId, 'summary'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/summary', { params: { path: { projectId } } })),
  });
  const phases = useQuery({
    queryKey: ['project', projectId, 'phases'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/phases', { params: { path: { projectId } } })),
  });
  const tasks = useQuery({
    queryKey: ['project', projectId, 'tasks'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/tasks', { params: { path: { projectId } } })),
  });
  const setStatus = useMutation({
    mutationFn: ({ taskId, ...body }: { taskId: string } & Schema<'UpdateTaskRequest'>) =>
      unwrap(api.PATCH('/tasks/{taskId}', { params: { path: { taskId } }, body })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['project', projectId] }),
  });

  const s = summary.data;
  const groups = [
    ...(phases.data?.data ?? []).map((ph) => ({
      id: ph.id,
      name: ph.name,
      tasks: (tasks.data?.data ?? []).filter((t) => t.phaseId === ph.id),
    })),
    { id: 'none', name: 'Sin fase', tasks: (tasks.data?.data ?? []).filter((t) => !t.phaseId) },
  ].filter((g) => g.tasks.length > 0 || g.id !== 'none');
  const today = todayIso();

  return (
    <div className="space-y-6">
      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Avance"
            value={`${s.tasks.progress} %`}
            hint={`${s.tasks.done} de ${s.tasks.total} tareas`}
          />
          <Stat
            label="Entregables aprobados"
            value={`${s.deliverables.approved}/${s.deliverables.total}`}
            hint={s.deliverables.inReview ? `${s.deliverables.inReview} en revisión` : undefined}
          />
          <Stat
            label="Tickets abiertos"
            value={s.tickets.open}
            tone={s.tickets.breached ? 'red' : s.tickets.atRisk ? 'amber' : undefined}
            hint={
              s.tickets.atRisk || s.tickets.breached
                ? `${s.tickets.atRisk} en riesgo · ${s.tickets.breached} vencidos`
                : 'SLA al día'
            }
          />
          {s.hours ? (
            <Stat
              label="Horas aprobadas"
              value={formatMinutes(s.hours.approvedMinutes)}
              tone={s.hours.bankUsedPct !== null && s.hours.bankUsedPct >= 90 ? 'red' : undefined}
              hint={
                s.hours.bankMinutes !== null
                  ? `${s.hours.bankUsedPct} % de la bolsa de ${formatMinutes(s.hours.bankMinutes)}`
                  : s.hours.pendingMinutes
                    ? `${formatMinutes(s.hours.pendingMinutes)} por aprobar`
                    : undefined
              }
            />
          ) : (
            <Stat
              label="Tareas bloqueadas"
              value={s.tasks.blocked}
              tone={s.tasks.blocked ? 'red' : undefined}
            />
          )}
        </div>
      )}
      {s && <Progress value={s.tasks.progress} tone="amber" />}
      {manager && (
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => setPlanning(true)}>
            <Plus className="size-4" /> Agregar fase o tarea
          </Button>
        </div>
      )}
      {planning && (
        <PlanDialog
          projectId={projectId}
          phases={phases.data?.data ?? []}
          members={members.data?.data ?? []}
          onClose={() => setPlanning(false)}
        />
      )}

      {tasks.isLoading || phases.isLoading ? (
        <Spinner />
      ) : groups.length === 0 ? (
        <Card>
          <Empty title="Este proyecto aún no tiene plan de trabajo" />
        </Card>
      ) : (
        groups.map((g) => {
          const done = g.tasks.filter((t) => t.status === 'done').length;
          return (
            <Card
              key={g.id}
              title={g.name}
              action={
                <span className="text-xs text-slate-500">
                  {done}/{g.tasks.length} hechas
                </span>
              }
            >
              {g.tasks.length === 0 ? (
                <p className="text-sm text-slate-500">Sin tareas.</p>
              ) : (
                <ul className="-mx-4 -my-4 divide-y divide-slate-100">
                  {g.tasks.map((t) => {
                    const late = t.dueDate && t.dueDate < today && t.status !== 'done';
                    return (
                      <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p
                            className={cx(
                              'text-sm',
                              t.status === 'done'
                                ? 'text-slate-400 line-through'
                                : 'text-slate-800',
                            )}
                          >
                            {t.title}
                            {t.deliverable && (
                              <Badge tone="violet" className="ml-2">
                                <Flag className="size-3" /> Entregable
                              </Badge>
                            )}
                          </p>
                          <p className="text-xs text-slate-500">
                            {name(t.assigneeId) ?? (t.assigneeId ? 'Asignada' : 'Sin responsable')}
                            {t.dueDate && (
                              <span className={cx(late && 'font-medium text-red-600')}>
                                {' '}
                                · vence {formatDate(t.dueDate)}
                              </span>
                            )}
                            {t.estimateMinutes && (
                              <> · estimado {formatMinutes(t.estimateMinutes)}</>
                            )}
                          </p>
                        </div>
                        {t.deliverable && manager && (
                          <div className="w-36 shrink-0">
                            <Select
                              value={t.deliverableStatus ?? 'pending'}
                              onChange={(e) =>
                                setStatus.mutate({
                                  taskId: t.id,
                                  deliverableStatus: e.target.value as Schema<'DeliverableStatus'>,
                                })
                              }
                              className="h-8 text-xs"
                              aria-label={`Entregable ${t.title}`}
                            >
                              {Object.entries(DELIVERABLE_LABEL).map(([k, label]) => (
                                <option key={k} value={k}>
                                  {label}
                                </option>
                              ))}
                            </Select>
                          </div>
                        )}
                        {t.deliverable && !manager && t.deliverableStatus && (
                          <Badge
                            tone={
                              t.deliverableStatus === 'approved'
                                ? 'green'
                                : t.deliverableStatus === 'rejected'
                                  ? 'red'
                                  : 'slate'
                            }
                          >
                            {DELIVERABLE_LABEL[t.deliverableStatus]}
                          </Badge>
                        )}
                        {manager || (t.assigneeId === me.data?.id && can('projects:manage')) ? (
                          <div className="w-36 shrink-0">
                            <Select
                              value={t.status}
                              onChange={(e) =>
                                setStatus.mutate({
                                  taskId: t.id,
                                  status: e.target.value as Schema<'TaskStatus'>,
                                })
                              }
                              className="h-8 text-xs"
                              aria-label={`Estado de ${t.title}`}
                            >
                              {Object.entries(TASK_STATUS_LABEL).map(([k, label]) => (
                                <option key={k} value={k}>
                                  {label}
                                </option>
                              ))}
                            </Select>
                          </div>
                        ) : (
                          <TaskStatusBadge status={t.status} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          );
        })
      )}
      {setStatus.error && <ErrorBox message={errorMessage(setStatus.error)} />}
    </div>
  );
}

function ProjectTickets({ projectId }: { projectId: string }) {
  const api = useApi();
  const tickets = useQuery({
    queryKey: ['tickets', 'project', projectId],
    queryFn: () =>
      unwrap(
        api.GET('/tickets', {
          params: {
            query: {
              projectId,
              status: ['new', 'assigned', 'in_progress', 'waiting_customer'],
              limit: 50,
            },
          },
        }),
      ),
  });
  return (
    <Card
      title="Tickets abiertos"
      action={
        <Link
          href={`/tickets?proyecto=${projectId}`}
          className="text-sm text-navy-700 hover:underline"
        >
          Ver todos
        </Link>
      }
    >
      {tickets.isLoading ? (
        <Spinner />
      ) : (tickets.data?.data.length ?? 0) === 0 ? (
        <Empty title="Sin tickets abiertos" />
      ) : (
        <ul className="-mx-4 -my-4 divide-y divide-slate-100">
          {tickets.data!.data.map((t) => (
            <li key={t.id}>
              <Link
                href={`/tickets/${t.code}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50"
              >
                <PriorityBadge priority={t.priority} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="font-mono text-xs text-slate-500">{t.code}</span> {t.title}
                </span>
                <SlaBadge sla={t.sla} />
                <StatusBadge status={t.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Team({ projectId }: { projectId: string }) {
  const api = useApi();
  const members = useQuery({
    queryKey: ['project', projectId, 'members'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/members', { params: { path: { projectId } } })),
  });
  const { can } = usePermissions();
  const [editing, setEditing] = useState(false);
  if (members.isLoading) return <Spinner />;
  return (
    <Card
      title="Equipo"
      action={
        can('projects:manage', 'project') &&
        can('users:read') && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Editar equipo
          </Button>
        )
      }
    >
      <ul className="-mx-4 -my-4 divide-y divide-slate-100">
        {(members.data?.data ?? []).map((m) => (
          <li key={m.userId} className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-9 place-items-center rounded-full bg-navy-50 text-sm font-semibold text-navy-800">
              {m.displayName
                .split(' ')
                .slice(0, 2)
                .map((w) => w[0])
                .join('')}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">{m.displayName}</p>
              <p className="truncate text-xs text-slate-500">{m.email}</p>
            </div>
            <Badge tone={m.role === 'pm' ? 'amber' : m.role === 'client' ? 'blue' : 'slate'}>
              {MEMBER_ROLE[m.role]}
            </Badge>
            {m.allocationPct !== null && (
              <span className="w-12 text-right text-xs text-slate-500">{m.allocationPct} %</span>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <TeamDialog
          projectId={projectId}
          members={members.data?.data ?? []}
          onClose={() => setEditing(false)}
        />
      )}
    </Card>
  );
}

function Billing({ projectId }: { projectId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const team = useQuery({
    queryKey: ['project', projectId, 'members'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/members', { params: { path: { projectId } } })),
  });
  const financials = useQuery({
    queryKey: ['project', projectId, 'financials'],
    enabled: can('reports:profitability'),
    retry: false,
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/financials', { params: { path: { projectId } } })),
  });
  const milestones = useQuery({
    queryKey: ['project', projectId, 'milestones'],
    queryFn: () =>
      unwrap(
        api.GET('/projects/{projectId}/billing-milestones', { params: { path: { projectId } } }),
      ),
  });
  const invoices = useQuery({
    queryKey: ['invoices', 'project', projectId],
    queryFn: () => unwrap(api.GET('/invoices', { params: { query: { projectId, limit: 50 } } })),
  });
  const markReady = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ready' | 'planned' | 'cancelled' }) =>
      unwrap(
        api.PATCH('/billing-milestones/{milestoneId}', {
          params: { path: { milestoneId: id } },
          body: { status },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['project', projectId] }),
  });
  const [creating, setCreating] = useState(false);
  const f = financials.data;
  const manage = can('billing:manage');

  return (
    <div className="space-y-6">
      {f && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label={f.revenueBasis === 'milestones' ? 'Ingreso (hitos)' : 'Ingreso (horas)'}
            value={formatMoney(f.revenue, f.currency)}
          />
          <Stat
            label="Margen"
            value={f.marginPct !== null ? `${f.marginPct.toFixed(1)} %` : '—'}
            tone={f.marginPct !== null && f.marginPct < 20 ? 'red' : 'green'}
            hint={`${formatMoney(f.margin, f.currency)} · costo ${formatMoney(f.cost, f.currency)}`}
          />
          <Stat
            label="Facturado"
            value={formatMoney(f.invoiced, f.currency)}
            hint={`Cobrado ${formatMoney(f.collected, f.currency)}`}
          />
          <Stat
            label="Por cobrar"
            value={formatMoney(f.outstanding, f.currency)}
            tone={Number(f.overdue) > 0 ? 'red' : undefined}
            hint={
              Number(f.overdue) > 0
                ? `${formatMoney(f.overdue, f.currency)} vencido`
                : 'Nada vencido'
            }
          />
        </div>
      )}
      {financials.error && (
        <p className="text-sm text-slate-500">{errorMessage(financials.error)}</p>
      )}

      {can('rates:read') && (
        <Card title="Tarifas por hora">
          <RatesEditor
            projectId={projectId}
            members={team.data?.data ?? []}
            canEdit={can('billing:manage')}
          />
        </Card>
      )}

      <Card
        title="Hitos de facturación"
        action={
          manage && (
            <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Hito
            </Button>
          )
        }
      >
        {milestones.isLoading ? (
          <Spinner />
        ) : (milestones.data?.data.length ?? 0) === 0 ? (
          <Empty title="Sin hitos de facturación" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Hito</th>
                <th>Vence</th>
                <th className="text-right">Monto</th>
                <th>Estado</th>
                {manage && <th />}
              </tr>
            </thead>
            <tbody>
              {milestones.data!.data.map((m) => (
                <tr key={m.id}>
                  <td className="font-medium text-slate-800">{m.name}</td>
                  <td className={cx(m.overdue && 'font-medium text-red-600')}>
                    {formatDate(m.dueDate)}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(m.amount, m.currency)}</td>
                  <td>
                    <MilestoneStatusBadge status={m.status} />
                  </td>
                  {manage && (
                    <td className="text-right">
                      {m.status === 'planned' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => markReady.mutate({ id: m.id, status: 'ready' })}
                        >
                          Marcar listo
                        </Button>
                      )}
                      {m.status === 'ready' && (
                        <ButtonLink
                          href={`/facturas?nueva=${projectId}`}
                          variant="ghost"
                          className="h-8 text-sm"
                        >
                          Facturar
                        </ButtonLink>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {markReady.error && <ErrorBox message={errorMessage(markReady.error)} />}
      </Card>

      <Card title="Facturas">
        {invoices.isLoading ? (
          <Spinner />
        ) : (invoices.data?.data.length ?? 0) === 0 ? (
          <Empty title="Sin facturas" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Número</th>
                <th>Emisión</th>
                <th>Vence</th>
                <th className="text-right">Monto</th>
                <th className="text-right">Saldo</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {invoices.data!.data.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td>
                    <Link
                      href={`/facturas/${inv.id}`}
                      className="font-medium text-navy-700 hover:underline"
                    >
                      {inv.number}
                    </Link>
                  </td>
                  <td>{formatDate(inv.issueDate)}</td>
                  <td>{formatDate(inv.dueDate)}</td>
                  <td className="text-right tabular-nums">
                    {formatMoney(inv.amount, inv.currency)}
                  </td>
                  <td className="text-right tabular-nums">
                    {formatMoney(inv.balance, inv.currency)}
                  </td>
                  <td>
                    <InvoiceStatusBadge status={inv.status} overdue={inv.overdue} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {manage && (
        <NewMilestone projectId={projectId} open={creating} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}

function NewMilestone({
  projectId,
  open,
  onClose,
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', amount: '', dueDate: todayIso() });
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/projects/{projectId}/billing-milestones', {
          params: { path: { projectId } },
          body: { name: form.name.trim(), amount: form.amount.trim(), dueDate: form.dueDate },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      setForm({ name: '', amount: '', dueDate: todayIso() });
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Nuevo hito de facturación"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={create.isPending}
            disabled={!form.name.trim() || !form.amount.trim()}
            onClick={() => create.mutate()}
          >
            Crear hito
          </Button>
        </>
      }
    >
      <Field label="Nombre">
        <Input
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Go-live, 30 % al firmar…"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Monto" hint="Moneda del contrato">
          <Input
            inputMode="decimal"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            placeholder="12000.00"
          />
        </Field>
        <Field label="Fecha comprometida">
          <Input
            type="date"
            value={form.dueDate}
            onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
          />
        </Field>
      </div>
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}
