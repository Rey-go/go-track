'use client';

import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { useState } from 'react';
import {
  Card,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, usePermissions } from '@/lib/api';
import { formatMinutes, formatMoney, todayIso } from '@/lib/format';

function monthStart(): string {
  return `${todayIso().slice(0, 8)}01`;
}

export default function ReportsPage() {
  const { can } = usePermissions();
  return (
    <>
      <PageHeader title="Informes" subtitle="Horas del equipo y cuentas por cobrar." />
      <div className="space-y-6">
        <HoursReport />
        {can('billing:read') && <Receivables />}
      </div>
    </>
  );
}

function HoursReport() {
  const api = useApi();
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(todayIso);
  const [groupBy, setGroupBy] = useState<'project' | 'user' | 'client'>('project');
  const report = useQuery({
    queryKey: ['reports', 'hours', from, to, groupBy],
    queryFn: () => unwrap(api.GET('/reports/hours', { params: { query: { from, to, groupBy } } })),
  });
  const rows = report.data?.rows ?? [];
  const max = Math.max(1, ...rows.map((r) => r.totalMinutes));
  const totals = report.data?.totals;

  return (
    <Card title="Horas">
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Desde">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Hasta">
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Agrupar por">
          <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}>
            <option value="project">Proyecto</option>
            <option value="user">Persona</option>
            <option value="client">Cliente</option>
          </Select>
        </Field>
      </div>
      {report.error && <ErrorBox message={errorMessage(report.error)} />}
      {report.isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty icon={<BarChart3 className="size-10" />} title="Sin horas en este período" />
      ) : (
        <Table>
          <thead>
            <tr>
              <th>
                {groupBy === 'project' ? 'Proyecto' : groupBy === 'user' ? 'Persona' : 'Cliente'}
              </th>
              <th className="w-1/3" />
              <th className="text-right">Total</th>
              <th className="text-right">Facturables</th>
              <th className="text-right">Aprobadas</th>
              <th className="text-right">Por aprobar</th>
              <th className="text-right">Borrador</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="font-medium text-slate-800">{r.label}</td>
                <td>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                    <div
                      className="bg-navy-700"
                      style={{ width: `${(r.approvedMinutes / max) * 100}%` }}
                    />
                    <div
                      className="bg-amber-500"
                      style={{ width: `${(r.submittedMinutes / max) * 100}%` }}
                    />
                    <div
                      className="bg-slate-300"
                      style={{ width: `${(r.draftMinutes / max) * 100}%` }}
                    />
                  </div>
                </td>
                <td className="text-right font-semibold tabular-nums">
                  {formatMinutes(r.totalMinutes)}
                </td>
                <td className="text-right tabular-nums">{formatMinutes(r.billableMinutes)}</td>
                <td className="text-right tabular-nums">{formatMinutes(r.approvedMinutes)}</td>
                <td className="text-right tabular-nums">{formatMinutes(r.submittedMinutes)}</td>
                <td className="text-right tabular-nums">{formatMinutes(r.draftMinutes)}</td>
              </tr>
            ))}
            {totals && (
              <tr className="font-semibold">
                <td>Total</td>
                <td />
                <td className="text-right tabular-nums">{formatMinutes(totals.totalMinutes)}</td>
                <td className="text-right tabular-nums">{formatMinutes(totals.billableMinutes)}</td>
                <td className="text-right tabular-nums">{formatMinutes(totals.approvedMinutes)}</td>
                <td className="text-right tabular-nums">
                  {formatMinutes(totals.submittedMinutes)}
                </td>
                <td className="text-right tabular-nums">{formatMinutes(totals.draftMinutes)}</td>
              </tr>
            )}
          </tbody>
        </Table>
      )}
      <p className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-full bg-navy-700" /> Aprobadas
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-full bg-amber-500" /> Por aprobar
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-full bg-slate-300" /> Borrador
        </span>
      </p>
    </Card>
  );
}

function Receivables() {
  const api = useApi();
  const report = useQuery({
    queryKey: ['reports', 'receivables'],
    queryFn: () => unwrap(api.GET('/reports/receivables')),
  });
  const rows = report.data?.rows ?? [];
  return (
    <Card title="Cuentas por cobrar">
      {report.error && <ErrorBox message={errorMessage(report.error)} />}
      {report.isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty title="Nada por cobrar" />
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Cliente</th>
              <th className="text-right">Por vencer</th>
              <th className="text-right">1–30 días</th>
              <th className="text-right">31–60</th>
              <th className="text-right">61–90</th>
              <th className="text-right">+90</th>
              <th className="text-right">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.clientId}-${r.currency}`}>
                <td className="font-medium text-slate-800">
                  {r.clientName} <span className="text-xs text-slate-400">{r.currency}</span>
                </td>
                <Aging value={r.aging.current} currency={r.currency} />
                <Aging value={r.aging.days1to30} currency={r.currency} />
                <Aging value={r.aging.days31to60} currency={r.currency} tone="text-amber-700" />
                <Aging value={r.aging.days61to90} currency={r.currency} tone="text-amber-700" />
                <Aging value={r.aging.over90} currency={r.currency} tone="text-red-600" />
                <td className="text-right font-semibold tabular-nums">
                  {formatMoney(r.outstanding, r.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function Aging({ value, currency, tone = '' }: { value: string; currency: string; tone?: string }) {
  const zero = Number(value) === 0;
  return (
    <td className={`text-right tabular-nums ${zero ? 'text-slate-300' : tone}`}>
      {zero ? '—' : formatMoney(value, currency)}
    </td>
  );
}
