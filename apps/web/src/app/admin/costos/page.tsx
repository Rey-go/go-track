'use client';

import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Wallet } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, usePeople, usePermissions } from '@/lib/api';
import { ROLE_LABEL, formatDate, formatMoney, todayIso } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

/** Costo por hora de cada persona de Go: base del margen de cada proyecto. */
export default function CostsPage() {
  const api = useApi();
  const { can } = usePermissions();
  const { people } = usePeople();
  const staff = people.filter((p) => !p.roles.every((r) => r === 'client'));
  const costs = useQueries({
    queries: staff.map((p) => ({
      queryKey: ['user', p.id, 'costs'],
      queryFn: () =>
        unwrap(api.GET('/users/{userId}/costs', { params: { path: { userId: p.id } } })),
    })),
  });
  const [editing, setEditing] = useState<Schema<'User'> | null>(null);
  const today = todayIso();
  const current = (list: Schema<'UserCost'>[] | undefined) =>
    (list ?? [])
      .filter((c) => c.validFrom <= today)
      .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];

  return (
    <>
      <PageHeader
        title="Costos por hora"
        subtitle="Lo que cuesta cada hora de cada persona. Se usa para calcular el margen de los proyectos; nadie más lo ve."
      />
      <Card>
        {people.length === 0 ? (
          <Spinner />
        ) : staff.length === 0 ? (
          <Empty icon={<Wallet className="size-10" />} title="No hay personas" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Persona</th>
                <th>Rol</th>
                <th className="text-right">Costo vigente</th>
                <th>Desde</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.map((p, i) => {
                const c = current(costs[i]?.data?.data);
                return (
                  <tr key={p.id}>
                    <td className="font-medium text-slate-800">{p.displayName}</td>
                    <td className="text-slate-500">
                      {p.roles.map((r) => ROLE_LABEL[r]).join(', ')}
                    </td>
                    <td className="text-right tabular-nums">
                      {costs[i]?.isLoading ? (
                        '…'
                      ) : c ? (
                        formatMoney(c.hourlyCost, c.currency)
                      ) : (
                        <span className="text-amber-700">Sin costo</span>
                      )}
                    </td>
                    <td className="text-slate-500">{c ? formatDate(c.validFrom) : '—'}</td>
                    <td className="text-right">
                      {can('billing:manage') && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                          Editar
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && (
        <CostDialog
          user={editing}
          initial={costs[staff.findIndex((p) => p.id === editing.id)]?.data?.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function CostDialog({
  user,
  initial,
  onClose,
}: {
  user: Schema<'User'>;
  initial: Schema<'UserCost'>[];
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [rows, setRows] = useState(initial.map((c) => ({ ...c })));
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/users/{userId}/costs', {
          params: { path: { userId: user.id } },
          body: {
            costs: rows.map((r) => ({
              hourlyCost: r.hourlyCost.trim(),
              currency: r.currency,
              validFrom: r.validFrom,
            })),
          },
        }),
      ),
    onSuccess: (data) => {
      qc.setQueryData(['user', user.id, 'costs'], data);
      onClose();
    },
  });
  const update = (i: number, patch: Partial<Schema<'UserCost'>>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Costo de ${user.displayName}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={save.isPending}
            disabled={rows.some((r) => !r.hourlyCost.trim())}
            onClick={() => save.mutate()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-500">
        Cada fila vale desde su fecha hasta la siguiente. Una por moneda si trabaja en proyectos de
        distinta moneda.
      </p>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            className="w-28"
            inputMode="decimal"
            value={r.hourlyCost}
            aria-label="Costo por hora"
            placeholder="35.00"
            onChange={(e) => update(i, { hourlyCost: e.target.value })}
          />
          <div className="w-24">
            <Select
              value={r.currency}
              aria-label="Moneda"
              onChange={(e) => update(i, { currency: e.target.value })}
            >
              {['USD', 'CLP', 'PEN', 'COP', 'MXN', 'EUR'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </div>
          <Input
            type="date"
            value={r.validFrom}
            aria-label="Desde"
            onChange={(e) => update(i, { validFrom: e.target.value })}
          />
          <button
            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
            aria-label="Quitar"
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ))}
      <Button
        size="sm"
        variant="secondary"
        onClick={() =>
          setRows([...rows, { hourlyCost: '', currency: 'USD', validFrom: todayIso() }])
        }
      >
        <Plus className="size-4" /> Agregar costo
      </Button>
      {save.error && <ErrorBox message={errorMessage(save.error)} />}
    </Dialog>
  );
}
