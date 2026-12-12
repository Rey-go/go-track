'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarX,
  ChevronDown,
  ChevronRight,
  FileText,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { ClientFields, type ClientDraft } from '@/components/client-form';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, usePeople, usePermissions } from '@/lib/api';
import { CONTRACT_TYPE_LABEL, PRIORITY_LABEL, formatDate, todayIso } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const api = useApi();
  const client = useQuery({
    queryKey: ['client', id],
    queryFn: () => unwrap(api.GET('/clients/{clientId}', { params: { path: { clientId: id } } })),
  });
  if (client.isLoading) return <Spinner />;
  if (client.error || !client.data) return <ErrorBox message={errorMessage(client.error)} />;
  const c = client.data;
  return (
    <>
      <Link
        href="/admin/clientes"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-900"
      >
        <ArrowLeft className="size-4" /> Clientes
      </Link>
      <PageHeader
        title={c.name}
        subtitle={
          <>
            <span className="font-mono">{c.code}</span> · {c.timezone}{' '}
            {c.status === 'inactive' && <Badge>Inactivo</Badge>}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_24rem]">
        <div className="space-y-6">
          <Contracts clientId={c.id} />
          <ClientData client={c} />
        </div>
        <div className="space-y-6">
          <Managers client={c} />
          <Holidays clientId={c.id} />
        </div>
      </div>
    </>
  );
}

function ClientData({ client }: { client: Schema<'Client'> }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const initial: ClientDraft = {
    code: client.code,
    name: client.name,
    country: client.country ?? '',
    timezone: client.timezone,
    businessHours: client.businessHours,
  };
  const [draft, setDraft] = useState(initial);
  useEffect(() => setDraft(initial), [client.updatedAt]);
  const save = useMutation({
    mutationFn: (body: Schema<'UpdateClientRequest'>) =>
      unwrap(api.PATCH('/clients/{clientId}', { params: { path: { clientId: client.id } }, body })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['client', client.id] });
      void qc.invalidateQueries({ queryKey: ['clients'] });
    },
  });
  const manage = can('clients:manage');
  return (
    <Card title="Datos y horario laboral">
      <fieldset disabled={!manage} className="space-y-4">
        <ClientFields value={draft} onChange={setDraft} editing />
      </fieldset>
      {save.error && (
        <div className="mt-3">
          <ErrorBox message={errorMessage(save.error)} />
        </div>
      )}
      {manage && (
        <div className="mt-4 flex justify-between gap-2">
          <Button
            variant="ghost"
            onClick={() =>
              save.mutate({ status: client.status === 'active' ? 'inactive' : 'active' })
            }
          >
            {client.status === 'active' ? 'Desactivar cliente' : 'Reactivar cliente'}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() =>
              save.mutate({
                name: draft.name.trim(),
                country: draft.country || null,
                timezone: draft.timezone,
                businessHours: draft.businessHours,
              })
            }
          >
            Guardar cambios
          </Button>
        </div>
      )}
    </Card>
  );
}

function Managers({ client }: { client: Schema<'Client'> }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const { people, name } = usePeople();
  const [selected, setSelected] = useState<string[]>(client.managerIds);
  useEffect(() => setSelected(client.managerIds), [client.managerIds]);
  const candidates = people.filter((p) =>
    p.roles.some((r) => ['delivery_manager', 'director', 'admin'].includes(r)),
  );
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/clients/{clientId}/managers', {
          params: { path: { clientId: client.id } },
          body: { userIds: selected },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['client', client.id] }),
  });
  const changed = [...selected].sort().join() !== [...client.managerIds].sort().join();
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Users className="size-4" /> Delivery Managers
        </span>
      }
    >
      <p className="mb-3 text-xs text-slate-500">
        Ven y gestionan todos los proyectos y tickets de este cliente.
      </p>
      {can('clients:manage') && can('users:read') ? (
        <div className="space-y-2">
          {candidates.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-navy-900"
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id),
                  )
                }
              />
              {p.displayName}
            </label>
          ))}
          {candidates.length === 0 && (
            <p className="text-sm text-slate-500">No hay personas con rol Delivery Manager.</p>
          )}
          {save.error && <ErrorBox message={errorMessage(save.error)} />}
          {changed && (
            <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
              Guardar
            </Button>
          )}
        </div>
      ) : (
        <p className="text-sm">
          {client.managerIds.map((id) => name(id) ?? 'Usuario').join(', ') || '—'}
        </p>
      )}
    </Card>
  );
}

function Holidays({ clientId }: { clientId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const holidays = useQuery({
    queryKey: ['client', clientId, 'holidays'],
    queryFn: () =>
      unwrap(api.GET('/clients/{clientId}/holidays', { params: { path: { clientId } } })),
  });
  const save = useMutation({
    mutationFn: (list: Schema<'Holiday'>[]) =>
      unwrap(
        api.PUT('/clients/{clientId}/holidays', {
          params: { path: { clientId } },
          body: { holidays: list },
        }),
      ),
    onSuccess: (data) => qc.setQueryData(['client', clientId, 'holidays'], data),
  });
  const [date, setDate] = useState(todayIso());
  const [label, setLabel] = useState('');
  const list = [...(holidays.data?.data ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const manage = can('clients:manage');
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <CalendarX className="size-4" /> Feriados
        </span>
      }
    >
      <p className="mb-3 text-xs text-slate-500">
        Días sin horario laboral: el SLA hábil no corre.
      </p>
      {holidays.isLoading ? (
        <Spinner />
      ) : (
        <ul className="mb-3 divide-y divide-slate-100 text-sm">
          {list.map((h) => (
            <li key={h.date} className="flex items-center gap-2 py-1.5">
              <span className="w-28 text-slate-500">{formatDate(h.date)}</span>
              <span className="flex-1">{h.name}</span>
              {manage && (
                <button
                  aria-label={`Quitar ${h.name}`}
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  onClick={() => save.mutate(list.filter((x) => x.date !== h.date))}
                >
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="py-1.5 text-slate-500">Sin feriados cargados.</li>}
        </ul>
      )}
      {manage && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!label.trim()) return;
            save.mutate([...list.filter((x) => x.date !== date), { date, name: label.trim() }]);
            setLabel('');
          }}
        >
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-40"
            aria-label="Fecha"
          />
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Navidad"
            aria-label="Nombre"
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={!label.trim()}
            aria-label="Agregar feriado"
          >
            <Plus className="size-4" />
          </Button>
        </form>
      )}
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
    </Card>
  );
}

function Contracts({ clientId }: { clientId: string }) {
  const api = useApi();
  const { can } = usePermissions();
  const contracts = useQuery({
    queryKey: ['client', clientId, 'contracts'],
    queryFn: () =>
      unwrap(api.GET('/clients/{clientId}/contracts', { params: { path: { clientId } } })),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = contracts.data?.data ?? [];
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <FileText className="size-4" /> Contratos y SLA
        </span>
      }
      action={
        can('clients:manage') && (
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> Contrato
          </Button>
        )
      }
    >
      {contracts.isLoading ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Empty title="Sin contratos">
          Crea un contrato para definir su SLA y asociarle proyectos.
        </Empty>
      ) : (
        <ul className="-mx-4 -my-4 divide-y divide-slate-100">
          {list.map((k) => (
            <li key={k.id}>
              <button
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
                onClick={() => setOpen(open === k.id ? null : k.id)}
                aria-expanded={open === k.id}
              >
                {open === k.id ? (
                  <ChevronDown className="size-4 text-slate-400" />
                ) : (
                  <ChevronRight className="size-4 text-slate-400" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-slate-900">{k.name}</span>
                  <span className="block text-xs text-slate-500">
                    <span className="font-mono">{k.code}</span> · {CONTRACT_TYPE_LABEL[k.type]} ·{' '}
                    {k.currency}
                    {k.hourBank ? ` · bolsa ${k.hourBank} h` : ''} · desde {formatDate(k.startDate)}
                    {k.endDate ? ` hasta ${formatDate(k.endDate)}` : ''}
                  </span>
                </span>
                <Badge tone={k.status === 'active' ? 'green' : 'slate'}>
                  {k.status === 'active' ? 'Vigente' : 'Inactivo'}
                </Badge>
              </button>
              {open === k.id && (
                <div className="space-y-4 bg-slate-50/60 px-4 py-4">
                  <SlaEditor contractId={k.id} />
                  {can('clients:manage') && <ContractEditor contract={k} />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {creating && <NewContract clientId={clientId} onClose={() => setCreating(false)} />}
    </Card>
  );
}

const PRIORITIES: Schema<'Priority'>[] = ['P1', 'P2', 'P3', 'P4'];
type Row = { enabled: boolean; first: string; resolution: string; business: boolean };

function toHours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}

function SlaEditor({ contractId }: { contractId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const policies = useQuery({
    queryKey: ['contract', contractId, 'sla'],
    enabled: can('sla:read'),
    queryFn: () =>
      unwrap(api.GET('/contracts/{contractId}/sla-policies', { params: { path: { contractId } } })),
  });
  const [rows, setRows] = useState<Record<Schema<'Priority'>, Row> | null>(null);
  useEffect(() => {
    if (!policies.data) return;
    const next = {} as Record<Schema<'Priority'>, Row>;
    for (const p of PRIORITIES) {
      const found = policies.data.data.find((x) => x.priority === p);
      next[p] = found
        ? {
            enabled: true,
            first: toHours(found.firstResponseMinutes),
            resolution: toHours(found.resolutionMinutes),
            business: found.businessHoursOnly,
          }
        : { enabled: false, first: '', resolution: '', business: true };
    }
    setRows(next);
  }, [policies.data]);
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/contracts/{contractId}/sla-policies', {
          params: { path: { contractId } },
          body: {
            policies: PRIORITIES.filter((p) => rows![p].enabled).map((p) => ({
              priority: p,
              firstResponseMinutes: Math.round(Number(rows![p].first) * 60),
              resolutionMinutes: Math.round(Number(rows![p].resolution) * 60),
              businessHoursOnly: rows![p].business,
            })),
          },
        }),
      ),
    onSuccess: (data) => qc.setQueryData(['contract', contractId, 'sla'], data),
  });
  if (!can('sla:read')) return null;
  if (!rows) return <Spinner />;
  const manage = can('sla:manage');
  const set = (p: Schema<'Priority'>, patch: Partial<Row>) =>
    setRows({ ...rows, [p]: { ...rows[p], ...patch } });
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <ShieldCheck className="size-4" /> SLA por prioridad
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="py-1 font-medium">Prioridad</th>
              <th className="py-1 font-medium">1.ª respuesta (h)</th>
              <th className="py-1 font-medium">Resolución (h)</th>
              <th className="py-1 font-medium">Solo horario hábil</th>
            </tr>
          </thead>
          <tbody>
            {PRIORITIES.map((p) => (
              <tr key={p}>
                <td className="py-1 pr-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-navy-900"
                      disabled={!manage}
                      checked={rows[p].enabled}
                      onChange={(e) => set(p, { enabled: e.target.checked })}
                    />
                    {PRIORITY_LABEL[p]}
                  </label>
                </td>
                <td className="py-1 pr-2">
                  <Input
                    inputMode="decimal"
                    className="h-8 w-24"
                    disabled={!manage || !rows[p].enabled}
                    value={rows[p].first}
                    onChange={(e) => set(p, { first: e.target.value })}
                    aria-label={`Primera respuesta ${p}`}
                  />
                </td>
                <td className="py-1 pr-2">
                  <Input
                    inputMode="decimal"
                    className="h-8 w-24"
                    disabled={!manage || !rows[p].enabled}
                    value={rows[p].resolution}
                    onChange={(e) => set(p, { resolution: e.target.value })}
                    aria-label={`Resolución ${p}`}
                  />
                </td>
                <td className="py-1">
                  <input
                    type="checkbox"
                    className="size-4 accent-navy-900"
                    disabled={!manage || !rows[p].enabled}
                    checked={rows[p].business}
                    onChange={(e) => set(p, { business: e.target.checked })}
                    aria-label={`Horario hábil ${p}`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Las prioridades sin marcar no tienen SLA. El cambio aplica a los tickets nuevos.
      </p>
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
      {manage && (
        <Button size="sm" className="mt-2" loading={save.isPending} onClick={() => save.mutate()}>
          Guardar SLA
        </Button>
      )}
    </div>
  );
}

function ContractEditor({ contract }: { contract: Schema<'Contract'> }) {
  const api = useApi();
  const qc = useQueryClient();
  const [name, setName] = useState(contract.name);
  const [endDate, setEndDate] = useState(contract.endDate ?? '');
  const [hourBank, setHourBank] = useState(contract.hourBank ? String(contract.hourBank) : '');
  const save = useMutation({
    mutationFn: (body: Schema<'UpdateContractRequest'>) =>
      unwrap(
        api.PATCH('/contracts/{contractId}', {
          params: { path: { contractId: contract.id } },
          body,
        }),
      ),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ['client', contract.clientId, 'contracts'] }),
  });
  return (
    <div className="border-t border-slate-200 pt-4">
      <h3 className="mb-2 text-sm font-semibold text-slate-800">Editar contrato</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Nombre">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Termina">
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <Field label="Bolsa (h)">
          <Input
            inputMode="numeric"
            value={hourBank}
            onChange={(e) => setHourBank(e.target.value.replace(/\D/g, ''))}
            placeholder="—"
          />
        </Field>
      </div>
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
      <div className="mt-3 flex justify-between gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            save.mutate({ status: contract.status === 'active' ? 'inactive' : 'active' })
          }
        >
          {contract.status === 'active' ? 'Dar de baja' : 'Reactivar'}
        </Button>
        <Button
          size="sm"
          loading={save.isPending}
          onClick={() =>
            save.mutate({
              name: name.trim(),
              endDate: endDate || null,
              hourBank: hourBank ? Number(hourBank) : null,
            })
          }
        >
          Guardar contrato
        </Button>
      </div>
    </div>
  );
}

function NewContract({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    code: '',
    name: '',
    type: 'time_materials' as Schema<'ContractType'>,
    currency: 'USD',
    startDate: todayIso(),
    endDate: '',
    hourBank: '',
  });
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/clients/{clientId}/contracts', {
          params: { path: { clientId } },
          body: {
            code: form.code,
            name: form.name.trim(),
            type: form.type,
            currency: form.currency,
            startDate: form.startDate,
            ...(form.endDate ? { endDate: form.endDate } : {}),
            ...(form.hourBank ? { hourBank: Number(form.hourBank) } : {}),
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['client', clientId, 'contracts'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Nuevo contrato"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={create.isPending}
            disabled={!form.code || !form.name.trim()}
            onClick={() => create.mutate()}
          >
            Crear contrato
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="Código">
          <Input
            value={form.code}
            onChange={(e) =>
              setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })
            }
            placeholder="ANDES-AMS"
          />
        </Field>
        <Field label="Nombre" className="col-span-2">
          <Input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Soporte AMS 2027"
          />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Tipo" className="col-span-2">
          <Select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as Schema<'ContractType'> })}
          >
            {Object.entries(CONTRACT_TYPE_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Moneda">
          <Select
            value={form.currency}
            onChange={(e) => setForm({ ...form, currency: e.target.value })}
          >
            {['USD', 'CLP', 'PEN', 'COP', 'MXN', 'EUR', 'CLF'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Inicio">
          <Input
            type="date"
            value={form.startDate}
            onChange={(e) => setForm({ ...form, startDate: e.target.value })}
          />
        </Field>
        <Field label="Término (opcional)">
          <Input
            type="date"
            value={form.endDate}
            onChange={(e) => setForm({ ...form, endDate: e.target.value })}
          />
        </Field>
        {form.type === 'hour_bank' && (
          <Field label="Bolsa (h)">
            <Input
              inputMode="numeric"
              value={form.hourBank}
              onChange={(e) => setForm({ ...form, hourBank: e.target.value.replace(/\D/g, '') })}
            />
          </Field>
        )}
      </div>
      <p className="text-xs text-slate-500">Después de crearlo, define su SLA por prioridad.</p>
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}
