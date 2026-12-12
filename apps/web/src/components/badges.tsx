import type { Schema } from '@go-track/sdk';
import { Clock, Pause, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  HEALTH_LABEL,
  INVOICE_STATUS_LABEL,
  MILESTONE_STATUS_LABEL,
  PROJECT_STATUS_LABEL,
  STATUS_LABEL,
  TASK_STATUS_LABEL,
  TIME_STATUS_LABEL,
  formatMinutes,
} from '@/lib/format';
import { Badge } from './ui';

export function StatusBadge({ status }: { status: Schema<'TicketStatus'> }) {
  const tone = (
    {
      new: 'blue',
      assigned: 'violet',
      in_progress: 'navy',
      waiting_customer: 'amber',
      resolved: 'green',
      closed: 'slate',
    } as const
  )[status];
  return <Badge tone={tone}>{STATUS_LABEL[status]}</Badge>;
}

export function PriorityBadge({ priority }: { priority: Schema<'Priority'> }) {
  const tone = ({ P1: 'red', P2: 'amber', P3: 'navy', P4: 'slate' } as const)[priority];
  return <Badge tone={tone}>{priority}</Badge>;
}

/** Semáforo del reloj SLA que más apura (respuesta o resolución). */
export function SlaBadge({ sla }: { sla: Schema<'TicketSla'> }) {
  const clocks = [sla.firstResponse, sla.resolution].filter(
    (c): c is Schema<'SlaClock'> => c !== null && c.status !== 'met',
  );
  if (clocks.length === 0) {
    if (sla.firstResponse || sla.resolution)
      return (
        <Badge tone="green">
          <ShieldCheck className="size-3" /> SLA cumplido
        </Badge>
      );
    return <span className="text-xs text-slate-400">Sin SLA</span>;
  }
  const worst = clocks.sort((a, b) => b.progress - a.progress)[0]!;
  const left = worst.targetMinutes - worst.consumedMinutes;
  if (worst.status === 'breached' || left <= 0)
    return (
      <Badge tone="red">
        <ShieldAlert className="size-3" /> Vencido
      </Badge>
    );
  if (worst.status === 'paused')
    return (
      <Badge tone="slate">
        <Pause className="size-3" /> Pausado
      </Badge>
    );
  const tone = worst.progress >= 90 ? 'red' : worst.progress >= 75 ? 'amber' : 'green';
  return (
    <Badge tone={tone}>
      <Clock className="size-3" /> {formatMinutes(left)}
    </Badge>
  );
}

export function HealthDot({ health }: { health: Schema<'ProjectHealth'> }) {
  const color = { green: 'bg-emerald-500', yellow: 'bg-amber-500', red: 'bg-red-500' }[health];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      <span className={`size-2.5 rounded-full ${color}`} aria-hidden />
      {HEALTH_LABEL[health]}
    </span>
  );
}

export function ProjectStatusBadge({ status }: { status: Schema<'ProjectStatus'> }) {
  const tone = ({ planned: 'blue', active: 'green', on_hold: 'amber', closed: 'slate' } as const)[
    status
  ];
  return <Badge tone={tone}>{PROJECT_STATUS_LABEL[status]}</Badge>;
}

export function TimeStatusBadge({ status }: { status: Schema<'TimeEntryStatus'> }) {
  const tone = ({ draft: 'slate', submitted: 'blue', approved: 'green', rejected: 'red' } as const)[
    status
  ];
  return <Badge tone={tone}>{TIME_STATUS_LABEL[status]}</Badge>;
}

export function TaskStatusBadge({ status }: { status: Schema<'TaskStatus'> }) {
  const tone = ({ todo: 'slate', in_progress: 'navy', blocked: 'red', done: 'green' } as const)[
    status
  ];
  return <Badge tone={tone}>{TASK_STATUS_LABEL[status]}</Badge>;
}

export function InvoiceStatusBadge({
  status,
  overdue,
}: {
  status: Schema<'InvoiceStatus'>;
  overdue?: boolean;
}) {
  if (overdue && status !== 'paid' && status !== 'void') return <Badge tone="red">Vencida</Badge>;
  const tone = ({ issued: 'blue', partially_paid: 'amber', paid: 'green', void: 'slate' } as const)[
    status
  ];
  return <Badge tone={tone}>{INVOICE_STATUS_LABEL[status]}</Badge>;
}

export function MilestoneStatusBadge({ status }: { status: Schema<'MilestoneStatus'> }) {
  const tone = (
    {
      planned: 'slate',
      ready: 'amber',
      invoiced: 'blue',
      partially_paid: 'violet',
      paid: 'green',
      cancelled: 'slate',
    } as const
  )[status];
  return <Badge tone={tone}>{MILESTONE_STATUS_LABEL[status]}</Badge>;
}
