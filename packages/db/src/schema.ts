import { ROLE_KEYS } from '@go-track/auth';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
};

export const userStatus = pgEnum('user_status', ['invited', 'active', 'suspended', 'deactivated']);

export const roleKey = pgEnum('role_key', ROLE_KEYS);

/** Personas habilitadas en go-track. La identidad la da Microsoft Entra ID (entra_oid). */
export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey(),
    entraOid: uuid().unique(),
    email: text().notNull(),
    displayName: text().notNull(),
    status: userStatus().notNull().default('invited'),
    lastLoginAt: timestamp({ withTimezone: true }),
    /** Versión del registro, para ETag / If-Match. */
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
    index('users_status_idx').on(t.status),
    check('users_email_check', sql`${t.email} ~ '^[^@\\s]+@[^@\\s]+$'`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleKey().notNull(),
    grantedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    grantedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] }), index('user_roles_role_idx').on(t.role)],
);

/** Registro de acciones sensibles. Solo admite inserciones (lo impide un trigger). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid().primaryKey(),
    actorId: uuid(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    ip: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_entity_idx').on(t.entityType, t.entityId),
    index('audit_log_actor_idx').on(t.actorId),
  ],
);

/** Respuestas guardadas por Idempotency-Key, para que un reintento no duplique la creación. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    responseStatus: integer().notNull(),
    responseBody: jsonb().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type AuditRow = typeof auditLog.$inferSelect;

// =============================================================================
// Etapa 1: clientes, contratos, SLA, proyectos y tickets
// =============================================================================

export const recordStatus = pgEnum('record_status', ['active', 'inactive']);
export const contractType = pgEnum('contract_type', [
  'fixed_price',
  'time_materials',
  'hour_bank',
  'ams',
]);
export const priority = pgEnum('priority', ['P1', 'P2', 'P3', 'P4']);
export const projectStatus = pgEnum('project_status', ['planned', 'active', 'on_hold', 'closed']);
export const projectHealth = pgEnum('project_health', ['green', 'yellow', 'red']);
export const projectMethodology = pgEnum('project_methodology', [
  'sap_activate',
  'agile',
  'waterfall',
  'support',
]);
export const memberRole = pgEnum('member_role', [
  'pm',
  'consultant',
  'support',
  'client',
  'observer',
]);
export const ticketType = pgEnum('ticket_type', [
  'incident',
  'request',
  'question',
  'change',
  'defect',
]);
export const ticketStatus = pgEnum('ticket_status', [
  'new',
  'assigned',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
]);
export const commentVisibility = pgEnum('comment_visibility', ['public', 'internal']);
export const slaMetric = pgEnum('sla_metric', ['first_response', 'resolution']);

/** Horario laboral: días ISO (1 = lunes) y horas locales "HH:mm". */
export interface BusinessHours {
  days: number[];
  start: string;
  end: string;
}

export const clients = pgTable(
  'clients',
  {
    id: uuid().primaryKey(),
    code: text().notNull(),
    name: text().notNull(),
    country: text(),
    timezone: text().notNull(),
    businessHours: jsonb().$type<BusinessHours>().notNull(),
    status: recordStatus().notNull().default('active'),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [uniqueIndex('clients_code_idx').on(sql`lower(${t.code})`)],
);

/** Delivery Managers asignados a cada cliente: definen el alcance `client`. */
export const clientManagers = pgTable(
  'client_managers',
  {
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.userId] }),
    index('client_managers_user_idx').on(t.userId),
  ],
);

export const clientHolidays = pgTable(
  'client_holidays',
  {
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    date: text().notNull(),
    name: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.date] }),
    check('client_holidays_date_check', sql`${t.date} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
  ],
);

export const contracts = pgTable(
  'contracts',
  {
    id: uuid().primaryKey(),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    code: text().notNull(),
    name: text().notNull(),
    type: contractType().notNull(),
    startDate: text().notNull(),
    endDate: text(),
    hourBank: integer(),
    currency: text().notNull(),
    status: recordStatus().notNull().default('active'),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('contracts_code_idx').on(sql`lower(${t.code})`),
    index('contracts_client_idx').on(t.clientId),
  ],
);

export const slaPolicies = pgTable(
  'sla_policies',
  {
    contractId: uuid()
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    priority: priority().notNull(),
    firstResponseMinutes: integer().notNull(),
    resolutionMinutes: integer().notNull(),
    /** false: el reloj corre 24x7 (típico en P1). */
    businessHoursOnly: boolean().notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.priority] }),
    check('sla_minutes_check', sql`${t.firstResponseMinutes} > 0 and ${t.resolutionMinutes} > 0`),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: uuid().primaryKey(),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    contractId: uuid().references(() => contracts.id, { onDelete: 'set null' }),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    methodology: projectMethodology().notNull().default('sap_activate'),
    status: projectStatus().notNull().default('planned'),
    health: projectHealth().notNull().default('green'),
    healthNote: text(),
    startDate: text(),
    endDate: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('projects_code_idx').on(sql`lower(${t.code})`),
    index('projects_client_idx').on(t.clientId),
  ],
);

/** Miembros del proyecto: definen el alcance `project`. */
export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRole().notNull(),
    allocationPct: integer(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index('project_members_user_idx').on(t.userId),
  ],
);

export const tickets = pgTable(
  'tickets',
  {
    id: uuid().primaryKey(),
    number: integer().notNull().generatedAlwaysAsIdentity({ startWith: 1000 }),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    contractId: uuid().references(() => contracts.id, { onDelete: 'set null' }),
    type: ticketType().notNull(),
    priority: priority().notNull(),
    status: ticketStatus().notNull().default('new'),
    title: text().notNull(),
    description: text().notNull(),
    module: text(),
    requesterId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assigneeId: uuid().references(() => users.id, { onDelete: 'set null' }),
    firstRespondedAt: timestamp({ withTimezone: true }),
    resolvedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('tickets_number_idx').on(t.number),
    index('tickets_project_idx').on(t.projectId),
    index('tickets_client_idx').on(t.clientId),
    index('tickets_assignee_idx').on(t.assigneeId),
    index('tickets_requester_idx').on(t.requesterId),
    index('tickets_status_idx').on(t.status),
  ],
);

/**
 * Reloj de SLA por ticket y métrica. Acumula los minutos consumidos (en horario laboral si
 * corresponde) para poder pausar y reanudar sin perder lo transcurrido.
 */
export const slaClocks = pgTable(
  'sla_clocks',
  {
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    metric: slaMetric().notNull(),
    targetMinutes: integer().notNull(),
    businessHoursOnly: boolean().notNull(),
    elapsedMinutes: integer().notNull().default(0),
    /** Desde cuándo corre el tramo actual (null si está en pausa o terminado). */
    runningSince: timestamp({ withTimezone: true }),
    dueAt: timestamp({ withTimezone: true }),
    completedAt: timestamp({ withTimezone: true }),
    breached: boolean().notNull().default(false),
    /** Último umbral de alerta enviado: 0, 50, 75, 90 o 100 (%). */
    alertLevel: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.metric] }), index('sla_clocks_due_idx').on(t.dueAt)],
);

export const ticketComments = pgTable(
  'ticket_comments',
  {
    id: uuid().primaryKey(),
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    authorId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    body: text().notNull(),
    visibility: commentVisibility().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ticket_comments_ticket_idx').on(t.ticketId, t.id)],
);

export const ticketWatchers = pgTable(
  'ticket_watchers',
  {
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.userId] })],
);

/**
 * Eventos de dominio (patrón outbox): se guardan en la misma transacción que el cambio y
 * el worker los procesa (notificaciones, webhooks) sin riesgo de perderlos.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid().primaryKey(),
    type: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    lastError: text(),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.id)
      .where(sql`${t.processedAt} is null`),
  ],
);

export type ClientRow = typeof clients.$inferSelect;
export type ContractRow = typeof contracts.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type TicketRow = typeof tickets.$inferSelect;
export type SlaClockRow = typeof slaClocks.$inferSelect;
export type CommentRow = typeof ticketComments.$inferSelect;

// =============================================================================
// Etapa 3: fases, tareas, entregables y horas
// =============================================================================

export const phaseStatus = pgEnum('phase_status', ['pending', 'in_progress', 'done']);
export const taskStatus = pgEnum('task_status', ['todo', 'in_progress', 'blocked', 'done']);
export const deliverableStatus = pgEnum('deliverable_status', [
  'pending',
  'in_review',
  'approved',
  'rejected',
]);
export const timeEntryStatus = pgEnum('time_entry_status', [
  'draft',
  'submitted',
  'approved',
  'rejected',
]);

export const projectPhases = pgTable(
  'project_phases',
  {
    id: uuid().primaryKey(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    position: integer().notNull(),
    status: phaseStatus().notNull().default('pending'),
    startDate: text(),
    endDate: text(),
    ...timestamps,
  },
  (t) => [index('project_phases_project_idx').on(t.projectId, t.position)],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid().primaryKey(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    phaseId: uuid().references(() => projectPhases.id, { onDelete: 'set null' }),
    title: text().notNull(),
    description: text(),
    assigneeId: uuid().references(() => users.id, { onDelete: 'set null' }),
    status: taskStatus().notNull().default('todo'),
    dueDate: text(),
    estimateMinutes: integer(),
    /** Entregable: requiere aprobación del PM o del cliente. */
    deliverable: boolean().notNull().default(false),
    deliverableStatus: deliverableStatus(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('tasks_project_idx').on(t.projectId),
    index('tasks_assignee_idx').on(t.assigneeId),
    index('tasks_phase_idx').on(t.phaseId),
  ],
);

export const timeEntries = pgTable(
  'time_entries',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    ticketId: uuid().references(() => tickets.id, { onDelete: 'restrict' }),
    taskId: uuid().references(() => tasks.id, { onDelete: 'restrict' }),
    date: text().notNull(),
    minutes: integer().notNull(),
    description: text().notNull(),
    billable: boolean().notNull().default(true),
    status: timeEntryStatus().notNull().default('draft'),
    approverId: uuid().references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp({ withTimezone: true }),
    rejectionReason: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('time_entries_user_date_idx').on(t.userId, t.date),
    index('time_entries_project_idx').on(t.projectId, t.date),
    index('time_entries_status_idx').on(t.status),
    check('time_entries_minutes_check', sql`${t.minutes} between 1 and 1440`),
    check('time_entries_target_check', sql`num_nonnulls(${t.ticketId}, ${t.taskId}) <= 1`),
  ],
);

export type PhaseRow = typeof projectPhases.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type TimeEntryRow = typeof timeEntries.$inferSelect;

// =============================================================================
// Etapa 4: tarifas, costos, hitos de facturación, facturas y pagos
// =============================================================================

/** Montos con 2 decimales. Drizzle los entrega como texto para no perder precisión. */
const money = () => numeric({ precision: 14, scale: 2 });

export const milestoneStatus = pgEnum('milestone_status', [
  'planned',
  'ready',
  'invoiced',
  'partially_paid',
  'paid',
  'cancelled',
]);
export const invoiceStatus = pgEnum('invoice_status', ['issued', 'partially_paid', 'paid', 'void']);
export const paymentMethod = pgEnum('payment_method', [
  'transfer',
  'check',
  'card',
  'cash',
  'other',
]);

/** Tarifa por hora del proyecto (moneda del contrato). Sin persona: tarifa general. */
export const projectRates = pgTable(
  'project_rates',
  {
    id: uuid().primaryKey(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    hourlyRate: money().notNull(),
    validFrom: text().notNull(),
  },
  (t) => [
    uniqueIndex('project_rates_unique_idx').on(
      t.projectId,
      sql`coalesce(${t.userId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.validFrom,
    ),
    check('project_rates_positive_check', sql`${t.hourlyRate} >= 0`),
  ],
);

/** Costo por hora de cada persona para Go (sueldo cargado), con historial. */
export const userCosts = pgTable(
  'user_costs',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    validFrom: text().notNull(),
    hourlyCost: money().notNull(),
    currency: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.validFrom] }),
    check('user_costs_positive_check', sql`${t.hourlyCost} >= 0`),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: uuid().primaryKey(),
    number: text().notNull(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    currency: text().notNull(),
    amount: money().notNull(),
    paidAmount: money().notNull().default('0'),
    status: invoiceStatus().notNull().default('issued'),
    issueDate: text().notNull(),
    dueDate: text().notNull(),
    notes: text(),
    voidReason: text(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('invoices_number_idx').on(sql`lower(${t.number})`),
    index('invoices_project_idx').on(t.projectId),
    index('invoices_client_idx').on(t.clientId),
    check(
      'invoices_amount_check',
      sql`${t.amount} > 0 and ${t.paidAmount} between 0 and ${t.amount}`,
    ),
  ],
);

export const billingMilestones = pgTable(
  'billing_milestones',
  {
    id: uuid().primaryKey(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    clientId: uuid()
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    description: text(),
    amount: money().notNull(),
    currency: text().notNull(),
    dueDate: text().notNull(),
    taskId: uuid().references(() => tasks.id, { onDelete: 'set null' }),
    status: milestoneStatus().notNull().default('planned'),
    invoiceId: uuid().references(() => invoices.id, { onDelete: 'set null' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('billing_milestones_project_idx').on(t.projectId, t.dueDate),
    index('billing_milestones_invoice_idx').on(t.invoiceId),
    check('billing_milestones_amount_check', sql`${t.amount} > 0`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey(),
    invoiceId: uuid()
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    amount: money().notNull(),
    paidOn: text().notNull(),
    method: paymentMethod().notNull(),
    reference: text(),
    recordedBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payments_invoice_idx').on(t.invoiceId),
    check('payments_amount_check', sql`${t.amount} > 0`),
  ],
);

export type ProjectRateRow = typeof projectRates.$inferSelect;
export type UserCostRow = typeof userCosts.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type MilestoneRow = typeof billingMilestones.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;

// =============================================================================
// Notificaciones
// =============================================================================

export const notificationCategory = pgEnum('notification_category', [
  'tickets',
  'mentions',
  'sla',
  'time',
  'billing',
]);
export const notificationPriority = pgEnum('notification_priority', ['normal', 'high', 'critical']);
export const notificationChannel = pgEnum('notification_channel', [
  'push',
  'email',
  'teams',
  'whatsapp',
]);
export const deliveryStatus = pgEnum('delivery_status', ['pending', 'sent', 'failed', 'skipped']);

/** Notificación en la app (siempre se crea). Los demás canales salen de aquí. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Evento de origen, por ejemplo ticket.assigned. */
    type: text().notNull(),
    category: notificationCategory().notNull(),
    priority: notificationPriority().notNull().default('normal'),
    title: text().notNull(),
    body: text().notNull(),
    link: text(),
    entityType: text(),
    entityId: text(),
    /** Evento del outbox que la originó (evita duplicados si se reprocesa). */
    eventId: uuid(),
    readAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_user_idx').on(t.userId, t.id),
    index('notifications_unread_idx')
      .on(t.userId)
      .where(sql`${t.readAt} is null`),
    uniqueIndex('notifications_event_user_idx').on(t.eventId, t.userId),
  ],
);

export type ChannelSet = { push: boolean; email: boolean; teams: boolean; whatsapp: boolean };

export const notificationSettings = pgTable('notification_settings', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  timezone: text().notNull().default('America/Santiago'),
  quietStart: text(),
  quietEnd: text(),
  /** Canales por categoría; lo que falta toma el valor por defecto. */
  channels: jsonb().$type<Partial<Record<string, ChannelSet>>>().notNull().default({}),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_idx').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
  ],
);

/** Envío de una notificación por un canal externo, con reintentos. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid().primaryKey(),
    notificationId: uuid()
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    channel: notificationChannel().notNull(),
    status: deliveryStatus().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    /** No antes de esta hora (reintentos u horario de silencio). */
    notBefore: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastError: text(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notification_deliveries_pending_idx')
      .on(t.notBefore)
      .where(sql`${t.status} = 'pending'`),
    index('notification_deliveries_notification_idx').on(t.notificationId),
  ],
);

export type NotificationRow = typeof notifications.$inferSelect;
export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type DeliveryRow = typeof notificationDeliveries.$inferSelect;

// =============================================================================
// WhatsApp
// =============================================================================

/** Número de WhatsApp vinculado a una cuenta, o el código pendiente para vincularlo. */
export const whatsappLinks = pgTable(
  'whatsapp_links',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Solo dígitos, con código de país (como lo envía Meta), por ejemplo 56912345678. */
    phone: text(),
    linkedAt: timestamp({ withTimezone: true }),
    /** SHA-256 del código pendiente: el código en claro nunca se guarda. */
    pendingCodeHash: text(),
    pendingExpiresAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('whatsapp_links_phone_idx').on(t.phone),
    uniqueIndex('whatsapp_links_code_idx').on(t.pendingCodeHash),
  ],
);

/** Mensajes entrantes ya procesados: Meta reintenta, así no se ejecuta dos veces. */
export const whatsappInbound = pgTable(
  'whatsapp_inbound',
  {
    messageId: text().primaryKey(),
    phone: text().notNull(),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    command: text(),
    ok: boolean().notNull().default(true),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('whatsapp_inbound_phone_idx').on(t.phone, t.receivedAt)],
);

export type WhatsAppLinkRow = typeof whatsappLinks.$inferSelect;
