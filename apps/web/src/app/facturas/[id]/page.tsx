'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Wallet } from 'lucide-react';
import Link from 'next/link';
import { use, useState } from 'react';
import { InvoiceStatusBadge } from '@/components/badges';
import {
  Button,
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
} from '@/components/ui';
import {
  errorMessage,
  idempotencyKey,
  unwrap,
  useApi,
  usePeople,
  usePermissions,
  useProjects,
} from '@/lib/api';
import {
  PAYMENT_METHOD_LABEL,
  formatDate,
  formatDateTime,
  formatMoney,
  todayIso,
} from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const api = useApi();
  const { can } = usePermissions();
  const { byId: projects } = useProjects();
  const { name } = usePeople();
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const invoice = useQuery({
    queryKey: ['invoice', id],
    queryFn: () =>
      unwrap(api.GET('/invoices/{invoiceId}', { params: { path: { invoiceId: id } } })),
  });
  if (invoice.isLoading) return <Spinner />;
  if (invoice.error || !invoice.data) return <ErrorBox message={errorMessage(invoice.error)} />;
  const inv = invoice.data;
  const project = projects.get(inv.projectId);
  const paidPct =
    inv.amount && Number(inv.amount) > 0
      ? Math.round((Number(inv.paidAmount ?? 0) / Number(inv.amount)) * 100)
      : 0;
  const open = inv.status === 'issued' || inv.status === 'partially_paid';

  return (
    <>
      <Link
        href="/facturas"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-900"
      >
        <ArrowLeft className="size-4" /> Facturación
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold text-navy-900">Factura {inv.number}</h1>
            <InvoiceStatusBadge status={inv.status} overdue={inv.overdue} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {project ? (
              <Link
                href={`/proyectos/${project.id}/facturacion`}
                className="text-navy-700 hover:underline"
              >
                {project.code} · {project.name}
              </Link>
            ) : (
              'Proyecto'
            )}{' '}
            · emitida {formatDate(inv.issueDate)} · vence {formatDate(inv.dueDate)}
          </p>
        </div>
        <div className="flex gap-2">
          {open && can('billing:manage') && inv.payments.length === 0 && (
            <Button variant="secondary" onClick={() => setVoiding(true)}>
              <Ban className="size-4" /> Anular
            </Button>
          )}
          {open && can('payments:record') && (
            <Button variant="accent" onClick={() => setPaying(true)}>
              <Wallet className="size-4" /> Registrar pago
            </Button>
          )}
        </div>
      </div>

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Monto" value={formatMoney(inv.amount, inv.currency)} />
        <Stat
          label="Pagado"
          value={formatMoney(inv.paidAmount, inv.currency)}
          tone={paidPct === 100 ? 'green' : undefined}
        />
        <Stat
          label="Saldo"
          value={formatMoney(inv.balance, inv.currency)}
          tone={inv.overdue ? 'red' : undefined}
        />
      </div>
      <div className="mb-6">
        <Progress value={paidPct} tone={paidPct === 100 ? 'green' : 'amber'} />
      </div>
      {inv.voidReason && <ErrorBox message={`Anulada: ${inv.voidReason}`} />}
      {inv.notes && (
        <Card title="Notas" className="mb-6">
          <p className="whitespace-pre-wrap text-sm text-slate-700">{inv.notes}</p>
        </Card>
      )}
      <Card title="Pagos">
        {inv.payments.length === 0 ? (
          <Empty title="Aún no hay pagos registrados" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Medio</th>
                <th>Referencia</th>
                <th>Registró</th>
                <th className="text-right">Monto</th>
              </tr>
            </thead>
            <tbody>
              {inv.payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paidOn)}</td>
                  <td>{PAYMENT_METHOD_LABEL[p.method]}</td>
                  <td className="text-slate-600">{p.reference ?? '—'}</td>
                  <td className="text-slate-600" title={formatDateTime(p.createdAt)}>
                    {name(p.recordedBy) ?? '—'}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(p.amount, inv.currency)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {paying && <RecordPayment invoice={inv} onClose={() => setPaying(false)} />}
      {voiding && <VoidInvoice invoice={inv} onClose={() => setVoiding(false)} />}
    </>
  );
}

function RecordPayment({
  invoice,
  onClose,
}: {
  invoice: Schema<'InvoiceDetail'>;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [key] = useState(idempotencyKey);
  const [amount, setAmount] = useState(invoice.balance ?? '');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [method, setMethod] = useState<Schema<'PaymentMethod'>>('transfer');
  const [reference, setReference] = useState('');
  const pay = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/invoices/{invoiceId}/payments', {
          params: { path: { invoiceId: invoice.id }, header: { 'Idempotency-Key': key } },
          body: {
            amount: amount.trim(),
            paidOn,
            method,
            ...(reference.trim() ? { reference: reference.trim() } : {}),
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Registrar pago"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={pay.isPending} disabled={!amount.trim()} onClick={() => pay.mutate()}>
            Registrar
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={`Monto (${invoice.currency})`}
          hint={`Saldo ${formatMoney(invoice.balance, invoice.currency)}`}
        >
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Fecha de pago">
          <Input
            type="date"
            value={paidOn}
            max={todayIso()}
            onChange={(e) => setPaidOn(e.target.value)}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Medio">
          <Select
            value={method}
            onChange={(e) => setMethod(e.target.value as Schema<'PaymentMethod'>)}
          >
            {Object.entries(PAYMENT_METHOD_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Referencia (opcional)">
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="N° de transferencia"
          />
        </Field>
      </div>
      {pay.error && <ErrorBox message={errorMessage(pay.error)} />}
    </Dialog>
  );
}

function VoidInvoice({
  invoice,
  onClose,
}: {
  invoice: Schema<'InvoiceDetail'>;
  onClose: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const voidIt = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/invoices/{invoiceId}/void', {
          params: { path: { invoiceId: invoice.id } },
          body: { reason: reason.trim() },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['invoice', invoice.id] });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Anular factura ${invoice.number}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            loading={voidIt.isPending}
            disabled={!reason.trim()}
            onClick={() => voidIt.mutate()}
          >
            Anular
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Los hitos de esta factura vuelven a quedar listos para facturar.
      </p>
      <Field label="Motivo">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Error en el monto"
        />
      </Field>
      {voidIt.error && <ErrorBox message={errorMessage(voidIt.error)} />}
    </Dialog>
  );
}
