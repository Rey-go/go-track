import { isInScope, type Permission, type RoleKey, scopeFor } from '@go-track/auth';
import {
  clientManagers,
  type Database,
  projectMembers,
  projects,
  ticketWatchers,
  userRoles,
  users,
} from '@go-track/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

type Executor = Pick<Database, 'select'>;

export type Category = 'tickets' | 'mentions' | 'sla' | 'time' | 'billing';
export type Priority = 'normal' | 'high' | 'critical';

/** Una notificación por redactar: el mismo mensaje para un grupo de personas. */
export interface Draft {
  userIds: string[];
  category: Category;
  priority: Priority;
  title: string;
  body: string;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  /**
   * Permiso que cada destinatario debe tener sobre el recurso. Si no lo tiene, no se le avisa:
   * una notificación nunca muestra lo que la API no le mostraría.
   */
  guard?: { permission: Permission; projectId?: string; clientId?: string; ownerIds?: string[] };
}

export interface OutboxEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}

const STATUS_LABEL: Record<string, string> = {
  new: 'Nuevo',
  assigned: 'Asignado',
  in_progress: 'En progreso',
  waiting_customer: 'Esperando al cliente',
  resolved: 'Resuelto',
  closed: 'Cerrado',
  cancelled: 'Cancelado',
};

const METRIC_LABEL: Record<string, string> = {
  first_response: 'primera respuesta',
  resolution: 'resolución',
};

const hours = (minutes: number) => {
  const h = minutes / 60;
  return Number.isInteger(h) ? `${h} h` : `${h.toFixed(1).replace('.', ',')} h`;
};

/**
 * Reglas de notificación: para cada evento de dominio, a quién se le avisa y con qué mensaje.
 * Refleja la tabla de docs/ARQUITECTURA.md (sección 8.3).
 */
export class NotificationRules {
  constructor(private readonly db: Executor) {}

  async draftsFor(event: OutboxEvent): Promise<Draft[]> {
    const p = event.payload as Record<string, any>;
    const actorId = (p.actorId as string | undefined) ?? null;
    const drafts = await this.rawDrafts(event.type, p);
    const result: Draft[] = [];
    for (const draft of drafts) {
      let userIds = [...new Set(draft.userIds.filter((id) => id && id !== actorId))];
      userIds = await this.activeOnly(userIds);
      if (draft.guard) userIds = await this.allowed(userIds, draft.guard);
      if (userIds.length) result.push({ ...draft, userIds });
    }
    // Si alguien califica para varios mensajes del mismo evento, recibe solo el primero.
    const seen = new Set<string>();
    return result
      .map((d) => ({ ...d, userIds: d.userIds.filter((id) => !seen.has(id) && seen.add(id)) }))
      .filter((d) => d.userIds.length);
  }

  private async rawDrafts(type: string, p: Record<string, any>): Promise<Draft[]> {
    switch (type) {
      case 'ticket.created':
        return this.ticketCreated(p);
      case 'ticket.assigned':
        return this.ticketAssigned(p);
      case 'ticket.status_changed':
        return this.ticketStatusChanged(p);
      case 'ticket.priority_changed':
        return this.ticketPriorityChanged(p);
      case 'ticket.commented':
        return this.ticketCommented(p);
      case 'sla.alert':
        return this.slaAlert(p);
      case 'time.submitted':
        return this.timeSubmitted(p);
      case 'time.approved':
      case 'time.rejected':
        return this.timeDecided(type, p);
      case 'billing_milestone.ready':
        return this.milestoneReady(p);
      case 'payment.received':
        return this.paymentReceived(p);
      default:
        return [];
    }
  }

  // ---------------------------------------------------------------------------
  // Tickets
  // ---------------------------------------------------------------------------

  private ticketBase(p: Record<string, any>) {
    return {
      link: `/tickets/${p.code}`,
      entityType: 'ticket',
      entityId: p.ticketId as string,
      guard: {
        permission: 'tickets:read' as Permission,
        projectId: p.projectId,
        clientId: p.clientId,
        ownerIds: [p.requesterId, p.assigneeId].filter(Boolean),
      },
    };
  }

  private async ticketCreated(p: Record<string, any>): Promise<Draft[]> {
    const critical = p.priority === 'P1';
    const recipients = [...(await this.projectRole(p.projectId, 'pm')), p.assigneeId];
    if (critical) recipients.push(...(await this.managers(p.clientId)));
    return [
      {
        ...this.ticketBase(p),
        userIds: recipients,
        category: 'tickets',
        priority: critical ? 'critical' : 'normal',
        title: `${critical ? '🚨 ' : ''}Nuevo ticket ${p.code} (${p.priority})`,
        body: p.title,
      },
    ];
  }

  private async ticketAssigned(p: Record<string, any>): Promise<Draft[]> {
    if (!p.assigneeId) return [];
    return [
      {
        ...this.ticketBase(p),
        userIds: [p.assigneeId],
        category: 'tickets',
        priority: p.priority === 'P1' ? 'critical' : p.priority === 'P2' ? 'high' : 'normal',
        title: `Te asignaron ${p.code} (${p.priority})`,
        body: p.title,
      },
    ];
  }

  private async ticketStatusChanged(p: Record<string, any>): Promise<Draft[]> {
    return [
      {
        ...this.ticketBase(p),
        userIds: [p.requesterId, ...(await this.watchers(p.ticketId))],
        category: 'tickets',
        priority: 'normal',
        title: `${p.code}: ${STATUS_LABEL[p.status] ?? p.status}`,
        body: p.title,
      },
    ];
  }

  private async ticketPriorityChanged(p: Record<string, any>): Promise<Draft[]> {
    const critical = p.priority === 'P1';
    const recipients = [p.assigneeId, ...(await this.watchers(p.ticketId))];
    if (critical) {
      recipients.push(
        ...(await this.projectRole(p.projectId, 'pm')),
        ...(await this.managers(p.clientId)),
      );
    }
    return [
      {
        ...this.ticketBase(p),
        userIds: recipients,
        category: 'tickets',
        priority: critical ? 'critical' : 'normal',
        title: `${p.code} cambió a ${p.priority} (antes ${p.previousPriority})`,
        body: p.title,
      },
    ];
  }

  private async ticketCommented(p: Record<string, any>): Promise<Draft[]> {
    const base = this.ticketBase(p);
    const guard =
      p.visibility === 'internal'
        ? { ...base.guard, permission: 'tickets:read-internal' as Permission }
        : base.guard;
    const mentioned = await this.usersByEmail((p.mentions as string[] | undefined) ?? []);
    return [
      {
        ...base,
        guard,
        userIds: mentioned,
        category: 'mentions',
        priority: 'normal',
        title: `Te mencionaron en ${p.code}`,
        body: p.title,
      },
      {
        ...base,
        guard,
        userIds: [p.requesterId, p.assigneeId, ...(await this.watchers(p.ticketId))],
        category: 'mentions',
        priority: 'normal',
        title: `Nuevo comentario en ${p.code}`,
        body: p.title,
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // SLA
  // ---------------------------------------------------------------------------

  private async slaAlert(p: Record<string, any>): Promise<Draft[]> {
    const level = p.level as number;
    const recipients: string[] = [];
    if (p.assigneeId) recipients.push(p.assigneeId);
    if (level >= 90 || !p.assigneeId)
      recipients.push(...(await this.projectRole(p.projectId, 'pm')));
    if (level >= 100) recipients.push(...(await this.managers(p.clientId)));
    const metric = METRIC_LABEL[p.metric] ?? p.metric;
    return [
      {
        ...this.ticketBase(p),
        userIds: recipients,
        category: 'sla',
        priority: level >= 100 ? 'critical' : 'high',
        title:
          level >= 100
            ? `⏰ SLA de ${metric} vencido en ${p.code}`
            : `SLA de ${metric} al ${level} % en ${p.code}`,
        body: `${p.title} · ${p.priority}`,
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Horas
  // ---------------------------------------------------------------------------

  private async timeSubmitted(p: Record<string, any>): Promise<Draft[]> {
    const [actor] = await this.db
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, p.actorId));
    const drafts: Draft[] = [];
    for (const projectId of (p.projectIds as string[]) ?? []) {
      const [project] = await this.db
        .select({ clientId: projects.clientId })
        .from(projects)
        .where(eq(projects.id, projectId));
      drafts.push({
        userIds: await this.projectRole(projectId, 'pm'),
        category: 'time',
        priority: 'normal',
        title: 'Horas por aprobar',
        body: `${actor?.name ?? 'Un consultor'} envió ${hours(p.minutes)} (${p.count} registros)`,
        link: `/horas/aprobar?userId=${p.actorId}`,
        entityType: 'user',
        entityId: p.actorId,
        guard: { permission: 'time:approve', projectId, clientId: project?.clientId },
      });
    }
    return drafts;
  }

  private async timeDecided(type: string, p: Record<string, any>): Promise<Draft[]> {
    const approved = type === 'time.approved';
    return [
      {
        userIds: [p.userId],
        category: 'time',
        priority: 'normal',
        title: approved ? 'Tus horas fueron aprobadas' : 'Tus horas fueron rechazadas',
        body: approved
          ? `${p.count} registro(s) aprobados`
          : `${p.count} registro(s) rechazados: ${p.reason ?? 'sin motivo'}`,
        link: '/horas',
        entityType: 'user',
        entityId: p.userId,
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Facturación
  // ---------------------------------------------------------------------------

  private async milestoneReady(p: Record<string, any>): Promise<Draft[]> {
    return [
      {
        userIds: [...(await this.withRole('finance')), ...(await this.managers(p.clientId))],
        category: 'billing',
        priority: 'normal',
        title: 'Hito listo para facturar',
        body: `${p.name} · ${p.amount} ${p.currency}`,
        link: `/proyectos/${p.projectId}/facturacion`,
        entityType: 'billing_milestone',
        entityId: p.milestoneId,
        guard: { permission: 'rates:read', projectId: p.projectId, clientId: p.clientId },
      },
    ];
  }

  private async paymentReceived(p: Record<string, any>): Promise<Draft[]> {
    return [
      {
        userIds: await this.managers(p.clientId),
        category: 'billing',
        priority: 'normal',
        title: `Pago recibido · factura ${p.number}`,
        body: `${p.amount} ${p.currency}${p.fullyPaid ? ' · factura pagada' : ''}`,
        link: `/facturas/${p.invoiceId}`,
        entityType: 'invoice',
        entityId: p.invoiceId,
        guard: { permission: 'rates:read', projectId: p.projectId, clientId: p.clientId },
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Consultas
  // ---------------------------------------------------------------------------

  private async projectRole(projectId: string, role: 'pm'): Promise<string[]> {
    if (!projectId) return [];
    const rows = await this.db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.role, role)));
    return rows.map((r) => r.userId);
  }

  private async managers(clientId: string): Promise<string[]> {
    if (!clientId) return [];
    const rows = await this.db
      .select({ userId: clientManagers.userId })
      .from(clientManagers)
      .where(eq(clientManagers.clientId, clientId));
    return rows.map((r) => r.userId);
  }

  private async watchers(ticketId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: ticketWatchers.userId })
      .from(ticketWatchers)
      .where(eq(ticketWatchers.ticketId, ticketId));
    return rows.map((r) => r.userId);
  }

  private async withRole(role: RoleKey): Promise<string[]> {
    const rows = await this.db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .where(eq(userRoles.role, role));
    return rows.map((r) => r.userId);
  }

  private async usersByEmail(emails: string[]): Promise<string[]> {
    if (!emails.length) return [];
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(sql`lower(${users.email})`, emails));
    return rows.map((r) => r.id);
  }

  private async activeOnly(userIds: string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, userIds), eq(users.status, 'active')));
    const active = new Set(rows.map((r) => r.id));
    return userIds.filter((id) => active.has(id));
  }

  /** Deja solo a quienes tienen el permiso sobre el recurso, con su alcance real. */
  private async allowed(userIds: string[], guard: NonNullable<Draft['guard']>): Promise<string[]> {
    if (!userIds.length) return [];
    const roles = await this.db
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(inArray(userRoles.userId, userIds));
    const memberships = await this.db
      .select({ userId: projectMembers.userId, projectId: projectMembers.projectId })
      .from(projectMembers)
      .where(inArray(projectMembers.userId, userIds));
    const managed = await this.db
      .select({ userId: clientManagers.userId, clientId: clientManagers.clientId })
      .from(clientManagers)
      .where(inArray(clientManagers.userId, userIds));

    return userIds.filter((userId) => {
      const scope = scopeFor(
        roles.filter((r) => r.userId === userId).map((r) => r.role),
        guard.permission,
      );
      if (!scope) return false;
      const actor = {
        userId,
        clientIds: managed.filter((m) => m.userId === userId).map((m) => m.clientId),
        projectIds: memberships.filter((m) => m.userId === userId).map((m) => m.projectId),
      };
      const owners = guard.ownerIds?.length ? guard.ownerIds : [null];
      return owners.some((ownerId) =>
        isInScope(scope, actor, {
          ownerId,
          projectId: guard.projectId ?? null,
          clientId: guard.clientId ?? null,
        }),
      );
    });
  }
}
