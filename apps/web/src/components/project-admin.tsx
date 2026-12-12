'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Dialog, ErrorBox, Field, Input, Select, Textarea } from './ui';
import { errorMessage, unwrap, useApi, useClients, usePeople } from '@/lib/api';
import {
  HEALTH_LABEL,
  METHODOLOGY_LABEL,
  PROJECT_STATUS_LABEL,
  ROLE_LABEL,
  parseDuration,
  todayIso,
} from '@/lib/format';
import type { Schema } from '@go-track/sdk';

/** Crear un proyecto: cliente, contrato (define SLA y moneda), código y fechas. */
export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const { clients } = useClients();
  const [form, setForm] = useState({
    clientId: '',
    contractId: '',
    code: '',
    name: '',
    description: '',
    methodology: 'sap_activate' as Schema<'ProjectMethodology'>,
    startDate: todayIso(),
    endDate: '',
  });
  const contracts = useQuery({
    queryKey: ['client', form.clientId, 'contracts'],
    enabled: Boolean(form.clientId),
    queryFn: () =>
      unwrap(
        api.GET('/clients/{clientId}/contracts', { params: { path: { clientId: form.clientId } } }),
      ),
  });
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/projects', {
          body: {
            clientId: form.clientId,
            code: form.code,
            name: form.name.trim(),
            methodology: form.methodology,
            ...(form.contractId ? { contractId: form.contractId } : {}),
            ...(form.description.trim() ? { description: form.description.trim() } : {}),
            ...(form.startDate ? { startDate: form.startDate } : {}),
            ...(form.endDate ? { endDate: form.endDate } : {}),
          },
        }),
      ),
    onSuccess: (project) => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      router.push(`/proyectos/${project.id}`);
    },
  });
  const active = clients.filter((c) => c.status === 'active');
  return (
    <Dialog
      open
      onClose={onClose}
      title="Nuevo proyecto"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={create.isPending}
            disabled={!form.clientId || !form.code || !form.name.trim()}
            onClick={() => create.mutate()}
          >
            Crear proyecto
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Cliente">
          <Select
            value={form.clientId}
            onChange={(e) => setForm({ ...form, clientId: e.target.value, contractId: '' })}
          >
            <option value="">Elige un cliente</option>
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Contrato" hint="Define el SLA y la moneda">
          <Select
            value={form.contractId}
            disabled={!form.clientId}
            onChange={(e) => setForm({ ...form, contractId: e.target.value })}
          >
            <option value="">Sin contrato</option>
            {(contracts.data?.data ?? [])
              .filter((k) => k.status === 'active')
              .map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Código">
          <Input
            value={form.code}
            onChange={(e) =>
              setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })
            }
            placeholder="AND-IBP"
          />
        </Field>
        <Field label="Nombre" className="col-span-2">
          <Input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Implementación IBP Supply"
          />
        </Field>
      </div>
      <Field label="Descripción (opcional)">
        <Textarea
          rows={2}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Metodología">
          <Select
            value={form.methodology}
            onChange={(e) =>
              setForm({ ...form, methodology: e.target.value as Schema<'ProjectMethodology'> })
            }
          >
            {Object.entries(METHODOLOGY_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Inicio">
          <Input
            type="date"
            value={form.startDate}
            onChange={(e) => setForm({ ...form, startDate: e.target.value })}
          />
        </Field>
        <Field label="Término">
          <Input
            type="date"
            value={form.endDate}
            onChange={(e) => setForm({ ...form, endDate: e.target.value })}
          />
        </Field>
      </div>
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}

/** Estado, salud, fechas y descripción del proyecto. */
export function EditProjectDialog({
  project,
  onClose,
}: {
  project: Schema<'Project'>;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name: project.name,
    description: project.description ?? '',
    status: project.status,
    health: project.health,
    healthNote: project.healthNote ?? '',
    startDate: project.startDate ?? '',
    endDate: project.endDate ?? '',
  });
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/projects/{projectId}', {
          params: { path: { projectId: project.id } },
          body: {
            name: form.name.trim(),
            description: form.description.trim() || null,
            status: form.status,
            health: form.health,
            healthNote: form.healthNote.trim() || null,
            startDate: form.startDate || null,
            endDate: form.endDate || null,
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', project.id] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Editar proyecto"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={save.isPending}
            disabled={!form.name.trim()}
            onClick={() => save.mutate()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <Field label="Nombre">
        <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label="Descripción">
        <Textarea
          rows={2}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Estado">
          <Select
            value={form.status}
            onChange={(e) =>
              setForm({ ...form, status: e.target.value as Schema<'ProjectStatus'> })
            }
          >
            {Object.entries(PROJECT_STATUS_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Salud">
          <Select
            value={form.health}
            onChange={(e) =>
              setForm({ ...form, health: e.target.value as Schema<'ProjectHealth'> })
            }
          >
            {Object.entries(HEALTH_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Nota de salud" hint="Qué pasa y qué se está haciendo. La ve todo el equipo.">
        <Input
          value={form.healthNote}
          onChange={(e) => setForm({ ...form, healthNote: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Inicio">
          <Input
            type="date"
            value={form.startDate}
            onChange={(e) => setForm({ ...form, startDate: e.target.value })}
          />
        </Field>
        <Field label="Término">
          <Input
            type="date"
            value={form.endDate}
            onChange={(e) => setForm({ ...form, endDate: e.target.value })}
          />
        </Field>
      </div>
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
    </Dialog>
  );
}

const MEMBER_ROLES: [Schema<'MemberRole'>, string][] = [
  ['pm', 'Project Manager'],
  ['consultant', 'Consultor'],
  ['support', 'Soporte'],
  ['client', 'Cliente'],
  ['observer', 'Observador'],
];

type Draft = { userId: string; role: Schema<'MemberRole'>; allocationPct: string };

/** Equipo del proyecto: quién está y con qué rol. Define quién ve el proyecto. */
export function TeamDialog({
  projectId,
  members,
  onClose,
}: {
  projectId: string;
  members: Schema<'ProjectMember'>[];
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { people } = usePeople();
  const [rows, setRows] = useState<Draft[]>(() =>
    members.map((m) => ({
      userId: m.userId,
      role: m.role,
      allocationPct: m.allocationPct === null ? '' : String(m.allocationPct),
    })),
  );
  const [adding, setAdding] = useState('');
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/projects/{projectId}/members', {
          params: { path: { projectId } },
          body: {
            members: rows.map((r) => ({
              userId: r.userId,
              role: r.role,
              ...(r.allocationPct !== ''
                ? { allocationPct: Math.min(100, Number(r.allocationPct)) }
                : {}),
            })),
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      onClose();
    },
  });
  const nameOf = (id: string) =>
    people.find((p) => p.id === id)?.displayName ??
    members.find((m) => m.userId === id)?.displayName ??
    'Usuario';
  const available = people.filter(
    (p) => p.status === 'active' && !rows.some((r) => r.userId === p.id),
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title="Equipo del proyecto"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Guardar equipo
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-500">
        Solo el equipo (y los responsables del cliente) ve este proyecto y sus tickets.
      </p>
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.userId} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm">{nameOf(r.userId)}</span>
            <div className="w-36">
              <Select
                className="h-8 text-xs"
                value={r.role}
                aria-label={`Rol de ${nameOf(r.userId)}`}
                onChange={(e) =>
                  setRows(
                    rows.map((x, j) =>
                      j === i ? { ...x, role: e.target.value as Schema<'MemberRole'> } : x,
                    ),
                  )
                }
              >
                {MEMBER_ROLES.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-20">
              <Input
                className="h-8 text-xs"
                inputMode="numeric"
                placeholder="% ded."
                aria-label={`Dedicación de ${nameOf(r.userId)}`}
                value={r.allocationPct}
                onChange={(e) =>
                  setRows(
                    rows.map((x, j) =>
                      j === i ? { ...x, allocationPct: e.target.value.replace(/\D/g, '') } : x,
                    ),
                  )
                }
              />
            </div>
            <button
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
              aria-label={`Quitar a ${nameOf(r.userId)}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Select
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          aria-label="Agregar persona"
        >
          <option value="">Agregar persona…</option>
          {available.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName} · {p.roles.map((r) => ROLE_LABEL[r]).join(', ')}
            </option>
          ))}
        </Select>
        <Button
          variant="secondary"
          disabled={!adding}
          aria-label="Agregar"
          onClick={() => {
            const person = people.find((p) => p.id === adding);
            const role: Schema<'MemberRole'> = person?.roles.includes('client')
              ? 'client'
              : person?.roles.includes('project_manager')
                ? 'pm'
                : person?.roles.includes('support_agent')
                  ? 'support'
                  : 'consultant';
            setRows([...rows, { userId: adding, role, allocationPct: '' }]);
            setAdding('');
          }}
        >
          <Plus className="size-4" />
        </Button>
      </div>
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
    </Dialog>
  );
}

/** Nueva fase o nueva tarea del plan de trabajo. */
export function PlanDialog({
  projectId,
  phases,
  members,
  onClose,
}: {
  projectId: string;
  phases: Schema<'Phase'>[];
  members: Schema<'ProjectMember'>[];
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [kind, setKind] = useState<'task' | 'phase'>(phases.length ? 'task' : 'phase');
  const [title, setTitle] = useState('');
  const [phaseId, setPhaseId] = useState(phases[0]?.id ?? '');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [estimate, setEstimate] = useState('');
  const [deliverable, setDeliverable] = useState(false);
  const minutes = parseDuration(estimate);
  useEffect(() => setPhaseId((p) => p || phases[0]?.id || ''), [phases]);
  const create = useMutation({
    mutationFn: async (): Promise<unknown> =>
      kind === 'phase'
        ? unwrap(
            api.POST('/projects/{projectId}/phases', {
              params: { path: { projectId } },
              body: { name: title.trim(), position: phases.length + 1 },
            }),
          )
        : unwrap(
            api.POST('/projects/{projectId}/tasks', {
              params: { path: { projectId } },
              body: {
                title: title.trim(),
                deliverable,
                ...(phaseId ? { phaseId } : {}),
                ...(assigneeId ? { assigneeId } : {}),
                ...(dueDate ? { dueDate } : {}),
                ...(minutes ? { estimateMinutes: minutes } : {}),
              },
            }),
          ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      setTitle('');
      if (kind === 'phase') setKind('task');
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Agregar al plan de trabajo"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Listo
          </Button>
          <Button
            loading={create.isPending}
            disabled={!title.trim()}
            onClick={() => create.mutate()}
          >
            Agregar {kind === 'phase' ? 'fase' : 'tarea'}
          </Button>
        </>
      }
    >
      <div className="flex gap-2">
        {(['task', 'phase'] as const).map((k) => (
          <Button
            key={k}
            size="sm"
            variant={kind === k ? 'primary' : 'secondary'}
            onClick={() => setKind(k)}
          >
            {k === 'task' ? 'Tarea' : 'Fase'}
          </Button>
        ))}
      </div>
      <Field label={kind === 'phase' ? 'Nombre de la fase' : 'Tarea'}>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={kind === 'phase' ? 'Realize' : 'Configurar planning area'}
        />
      </Field>
      {kind === 'task' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Fase">
              <Select value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
                <option value="">Sin fase</option>
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Responsable">
              <Select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">Sin responsable</option>
                {members
                  .filter((m) => m.role !== 'client' && m.role !== 'observer')
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.displayName}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Vence">
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
            <Field label="Estimado" hint="20h, 90m">
              <Input value={estimate} onChange={(e) => setEstimate(e.target.value)} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-navy-900"
              checked={deliverable}
              onChange={(e) => setDeliverable(e.target.checked)}
            />
            Es un entregable (requiere aprobación)
          </label>
        </>
      )}
      {create.isSuccess && (
        <p className="text-sm text-emerald-700">Agregado. Puedes seguir agregando.</p>
      )}
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}

/** Tarifas por hora del proyecto: general y por persona, con fecha de vigencia. */
export function RatesEditor({
  projectId,
  members,
  canEdit,
}: {
  projectId: string;
  members: Schema<'ProjectMember'>[];
  canEdit: boolean;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const rates = useQuery({
    queryKey: ['project', projectId, 'rates'],
    queryFn: () =>
      unwrap(api.GET('/projects/{projectId}/rates', { params: { path: { projectId } } })),
  });
  const [rows, setRows] = useState<{ userId: string; hourlyRate: string; validFrom: string }[]>([]);
  useEffect(() => {
    if (rates.data)
      setRows(
        rates.data.data.map((r) => ({
          userId: r.userId ?? '',
          hourlyRate: r.hourlyRate,
          validFrom: r.validFrom,
        })),
      );
  }, [rates.data]);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/projects/{projectId}/rates', {
          params: { path: { projectId } },
          body: {
            rates: rows.map((r) => ({
              userId: r.userId || null,
              hourlyRate: r.hourlyRate.trim(),
              validFrom: r.validFrom,
            })),
          },
        }),
      ),
    onSuccess: (data) => {
      qc.setQueryData(['project', projectId, 'rates'], data);
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'financials'] });
    },
  });
  if (rates.isLoading || !rates.data) return null;
  const people = members.filter((m) => m.role !== 'client' && m.role !== 'observer');
  const nameOf = (id: string) =>
    id ? (members.find((m) => m.userId === id)?.displayName ?? 'Persona') : 'Tarifa general';
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">
        Moneda: {rates.data.currency ?? 'sin contrato'}. La tarifa por persona reemplaza a la
        general desde su fecha.
      </p>
      {rows.length === 0 && (
        <p className="text-sm text-slate-500">Sin tarifas: las horas no suman ingreso.</p>
      )}
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          {canEdit ? (
            <div className="min-w-0 flex-1">
              <Select
                className="h-8 text-xs"
                value={r.userId}
                aria-label="Persona"
                onChange={(e) =>
                  setRows(rows.map((x, j) => (j === i ? { ...x, userId: e.target.value } : x)))
                }
              >
                <option value="">Tarifa general</option>
                {people.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <span className="flex-1 text-sm">{nameOf(r.userId)}</span>
          )}
          <div className="w-28">
            <Input
              className="h-8 text-xs"
              inputMode="decimal"
              disabled={!canEdit}
              value={r.hourlyRate}
              aria-label="Tarifa por hora"
              onChange={(e) =>
                setRows(rows.map((x, j) => (j === i ? { ...x, hourlyRate: e.target.value } : x)))
              }
            />
          </div>
          <div className="w-36">
            <Input
              className="h-8 text-xs"
              type="date"
              disabled={!canEdit}
              value={r.validFrom}
              aria-label="Vigente desde"
              onChange={(e) =>
                setRows(rows.map((x, j) => (j === i ? { ...x, validFrom: e.target.value } : x)))
              }
            />
          </div>
          {canEdit && (
            <button
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
              aria-label="Quitar tarifa"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      ))}
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
      {canEdit && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setRows([...rows, { userId: '', hourlyRate: '', validFrom: todayIso() }])
            }
          >
            <Plus className="size-4" /> Tarifa
          </Button>
          <Button
            size="sm"
            loading={save.isPending}
            disabled={rows.some((r) => !r.hourlyRate.trim())}
            onClick={() => save.mutate()}
          >
            Guardar tarifas
          </Button>
        </div>
      )}
    </div>
  );
}
