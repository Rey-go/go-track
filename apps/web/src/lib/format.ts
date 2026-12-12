import type { Schema } from '@go-track/sdk';

export const STATUS_LABEL: Record<Schema<'TicketStatus'>, string> = {
  new: 'Nuevo',
  assigned: 'Asignado',
  in_progress: 'En curso',
  waiting_customer: 'Esperando cliente',
  resolved: 'Resuelto',
  closed: 'Cerrado',
};

export const TYPE_LABEL: Record<Schema<'TicketType'>, string> = {
  incident: 'Incidente',
  request: 'Solicitud',
  question: 'Consulta',
  change: 'Cambio',
  defect: 'Defecto',
};

export const PRIORITY_LABEL: Record<Schema<'Priority'>, string> = {
  P1: 'P1 · Crítica',
  P2: 'P2 · Alta',
  P3: 'P3 · Media',
  P4: 'P4 · Baja',
};

/** Transiciones que la API permite desde cada estado. */
export const NEXT_STATUS: Record<Schema<'TicketStatus'>, Schema<'TicketStatus'>[]> = {
  new: ['in_progress', 'waiting_customer', 'resolved', 'closed'],
  assigned: ['in_progress', 'waiting_customer', 'resolved', 'closed'],
  in_progress: ['waiting_customer', 'resolved', 'closed'],
  waiting_customer: ['in_progress', 'resolved', 'closed'],
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
};

export const PROJECT_STATUS_LABEL: Record<Schema<'ProjectStatus'>, string> = {
  planned: 'Planificado',
  active: 'Activo',
  on_hold: 'En pausa',
  closed: 'Cerrado',
};

export const HEALTH_LABEL: Record<Schema<'ProjectHealth'>, string> = {
  green: 'En orden',
  yellow: 'Atención',
  red: 'En riesgo',
};

export const TIME_STATUS_LABEL: Record<Schema<'TimeEntryStatus'>, string> = {
  draft: 'Borrador',
  submitted: 'Enviada',
  approved: 'Aprobada',
  rejected: 'Rechazada',
};

export const TASK_STATUS_LABEL: Record<Schema<'TaskStatus'>, string> = {
  todo: 'Por hacer',
  in_progress: 'En curso',
  blocked: 'Bloqueada',
  done: 'Hecha',
};

export const INVOICE_STATUS_LABEL: Record<Schema<'InvoiceStatus'>, string> = {
  issued: 'Emitida',
  partially_paid: 'Pago parcial',
  paid: 'Pagada',
  void: 'Anulada',
};

export const MILESTONE_STATUS_LABEL: Record<Schema<'MilestoneStatus'>, string> = {
  planned: 'Planificado',
  ready: 'Listo para facturar',
  invoiced: 'Facturado',
  partially_paid: 'Pago parcial',
  paid: 'Pagado',
  cancelled: 'Cancelado',
};

export const PAYMENT_METHOD_LABEL: Record<Schema<'PaymentMethod'>, string> = {
  transfer: 'Transferencia',
  check: 'Cheque',
  card: 'Tarjeta',
  cash: 'Efectivo',
  other: 'Otro',
};

export const ROLE_LABEL: Record<Schema<'RoleKey'>, string> = {
  super_admin: 'Super Admin',
  admin: 'Administrador',
  director: 'Director',
  finance: 'Finanzas',
  delivery_manager: 'Delivery Manager',
  project_manager: 'Project Manager',
  consultant: 'Consultor',
  support_agent: 'Agente de soporte',
  client: 'Cliente',
};

export const USER_STATUS_LABEL: Record<Schema<'UserStatus'>, string> = {
  invited: 'Invitado',
  active: 'Activo',
  suspended: 'Suspendido',
  deactivated: 'Desactivado',
};

const dateFmt = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const dateTimeFmt = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  // Las fechas ISO sin hora (YYYY-MM-DD) se muestran tal cual, sin correr por zona horaria.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return dateFmt.format(date);
}

export function formatDateTime(value?: string | null): string {
  return value ? dateTimeFmt.format(new Date(value)) : '—';
}

export function timeAgo(value: string): string {
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return 'recién';
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(-hours, 'hour');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return rtf.format(-days, 'day');
  return formatDate(value);
}

export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m} min`;
  return m === 0 ? `${sign}${h} h` : `${sign}${h} h ${m} min`;
}

export function formatMoney(amount: string | null | undefined, currency: string): string {
  if (amount === null || amount === undefined) return '—';
  const value = Number(amount);
  try {
    return new Intl.NumberFormat('es-CL', {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'CLP' ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString('es-CL')}`;
  }
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Lunes de la semana de una fecha ISO. */
export function weekStart(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  const offset = (d.getDay() + 6) % 7;
  return addDays(iso, -offset);
}

/** "1h30", "1.5h", "90m", "2" → minutos. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  const hm = /^(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*m?)?$/.exec(t);
  if (hm) return Math.round(Number(hm[1]) * 60 + Number(hm[2] ?? 0));
  const m = /^(\d+)\s*m(?:in)?$/.exec(t);
  if (m) return Number(m[1]);
  const colon = /^(\d+):(\d{2})$/.exec(t);
  if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
  const plain = /^\d+(?:\.\d+)?$/.exec(t);
  if (plain) return Math.round(Number(t) * 60);
  return null;
}

export const CONTRACT_TYPE_LABEL: Record<Schema<'ContractType'>, string> = {
  fixed_price: 'Precio fijo (hitos)',
  time_materials: 'Horas × tarifa',
  hour_bank: 'Bolsa de horas',
  ams: 'Soporte mensual (AMS)',
};

export const METHODOLOGY_LABEL: Record<Schema<'ProjectMethodology'>, string> = {
  sap_activate: 'SAP Activate',
  agile: 'Ágil',
  waterfall: 'Cascada',
  support: 'Soporte',
};

export const WEEKDAYS = [
  [1, 'Lu'],
  [2, 'Ma'],
  [3, 'Mi'],
  [4, 'Ju'],
  [5, 'Vi'],
  [6, 'Sá'],
  [7, 'Do'],
] as const;

/** Zonas horarias más usadas por los clientes de Go (se puede escribir cualquier otra IANA). */
export const TIMEZONES = [
  'America/Santiago',
  'America/Lima',
  'America/Bogota',
  'America/Mexico_City',
  'America/Argentina/Buenos_Aires',
  'America/Sao_Paulo',
  'America/Panama',
  'America/New_York',
  'Europe/Madrid',
  'UTC',
];
