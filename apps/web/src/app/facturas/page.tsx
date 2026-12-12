'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Receipt } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { InvoiceStatusBadge } from '@/components/badges';
import {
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
  Table,
  Textarea,
} from '@/components/ui';
import {
  errorMessage,
  idempotencyKey,
  unwrap,
  useApi,
  usePermissions,
  useProjects,
} from '@/lib/api';
import { INVOICE_STATUS_LABEL, addDays, formatDate, formatMoney, todayIso } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function InvoicesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Invoices />
    </Suspense>
  );
}

function Invoices() {
  const api = useApi();
  const params = useSearchParams();
  const { can } = usePermissions();
  const { byId: projects } = useProjects();
  const [status, setStatus] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [creating, setCreating] = useState(params.get('nueva'));

  const invoices = useInfiniteQuery({
    queryKey: ['invoices', 'list', status, overdue],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/invoices', {
          params: {
            query: {
              limit: 50,
              cursor: pageParam,
              ...(status ? { status: status as Schema<'InvoiceStatus'> } : {}),
              ...(overdue ? { overdue: true } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const rows = invoices.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <>
      <PageHeader
        title="Facturación"
        subtitle="Facturas emitidas, pagos y saldos por cobrar."
        actions={
          can('billing:manage') && (
            <Button variant="accent" onClick={() => setCreating('')}>
              <Plus className="size-4" /> Nueva factura
            </Button>
          )
        }
      />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="w-48">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado">
              <option value="">Todos los estados</option>
              {Object.entries(INVOICE_STATUS_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              className="size-4 accent-navy-900"
              checked={overdue}
              onChange={(e) => setOverdue(e.target.checked)}
            />
            Solo vencidas
          </label>
        </div>
        {invoices.error && <ErrorBox message={errorMessage(invoices.error)} />}
        {invoices.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Receipt className="size-10" />} title="No hay facturas" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Número</th>
                <th>Proyecto</th>
                <th>Emisión</th>
                <th>Vence</th>
                <th className="text-right">Monto</th>
                <th className="text-right">Saldo</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td>
                    <Link
                      href={`/facturas/${inv.id}`}
                      className="font-medium text-navy-700 hover:underline"
                    >
                      {inv.number}
                    </Link>
                  </td>
                  <td className="text-slate-600">{projects.get(inv.projectId)?.code ?? '—'}</td>
                  <td>{formatDate(inv.issueDate)}</td>
                  <td className={inv.overdue ? 'font-medium text-red-600' : ''}>
                    {formatDate(inv.dueDate)}
                  </td>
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
        {invoices.hasNextPage && (
          <div className="mt-4 text-center">
            <Button
              variant="secondary"
              loading={invoices.isFetchingNextPage}
              onClick={() => void invoices.fetchNextPage()}
            >
              Cargar más
            </Button>
          </div>
        )}
      </Card>
      {creating !== null && (
        <NewInvoice initialProjectId={creating} onClose={() => setCreating(null)} />
      )}
    </>
  );
}

function NewInvoice({
  initialProjectId,
  onClose,
}: {
  initialProjectId: string;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const { projects } = useProjects();
  const [key] = useState(idempotencyKey);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [number, setNumber] = useState('');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(addDays(todayIso(), 30));
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const milestones = useQuery({
    queryKey: ['project', projectId, 'milestones'],
    enabled: Boolean(projectId),
    queryFn: () =>
      unwrap(
        api.GET('/projects/{projectId}/billing-milestones', { params: { path: { projectId } } }),
      ),
  });
  const ready = (milestones.data?.data ?? []).filter((m) => m.status === 'ready');
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/invoices', {
          params: { header: { 'Idempotency-Key': key } },
          body: {
            projectId,
            number: number.trim(),
            issueDate,
            dueDate,
            ...(picked.size ? { milestoneIds: [...picked] } : { amount: amount.trim() }),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          },
        }),
      ),
    onSuccess: (inv) => {
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      void qc.invalidateQueries({ queryKey: ['project'] });
      router.push(`/facturas/${inv.id}`);
    },
  });
  const valid = projectId && number.trim() && (picked.size > 0 || amount.trim());

  return (
    <Dialog
      open
      onClose={onClose}
      title="Nueva factura"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={create.isPending} disabled={!valid} onClick={() => create.mutate()}>
            Emitir factura
          </Button>
        </>
      }
    >
      <Field label="Proyecto">
        <Select
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setPicked(new Set());
          }}
        >
          <option value="">Elige un proyecto</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Número">
          <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="F-1024" />
        </Field>
        <Field label="Emisión">
          <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
        </Field>
        <Field label="Vence">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      {ready.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-medium text-slate-700">
            Hitos listos para facturar
          </legend>
          {ready.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-navy-900"
                checked={picked.has(m.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(m.id);
                  else next.delete(m.id);
                  setPicked(next);
                }}
              />
              <span className="flex-1">{m.name}</span>
              <span className="tabular-nums text-slate-600">
                {formatMoney(m.amount, m.currency)}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {picked.size === 0 && (
        <Field
          label="Monto"
          hint={ready.length ? 'O elige hitos arriba.' : 'En la moneda del contrato.'}
        >
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="8500.00"
          />
        </Field>
      )}
      <Field label="Notas (opcional)">
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}
