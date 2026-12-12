import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { type GoTrackClient, GoTrackError, type Schema, unwrap } from '@go-track/sdk';
import { z } from 'zod';

const TICKET_STATUS = [
  'new',
  'assigned',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
] as const;
const OPEN_STATUS = ['new', 'assigned', 'in_progress', 'waiting_customer'] as const;
const PRIORITY = ['P1', 'P2', 'P3', 'P4'] as const;
const TICKET_TYPE = ['incident', 'request', 'question', 'change', 'defect'] as const;

const ticketRef = z.string().min(1).describe('Código del ticket (GT-1042) o su ID');
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato AAAA-MM-DD');

export interface ToolContext {
  api: GoTrackClient;
  /** URL de la app web, para devolver enlaces. */
  appUrl: string;
}

type Ticket = Schema<'Ticket'>;

/** Ticket resumido: lo que un agente necesita sin ruido. */
function brief(t: Ticket, appUrl: string) {
  return {
    code: t.code,
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    type: t.type,
    projectId: t.projectId,
    assigneeId: t.assigneeId,
    sla: t.sla
      ? {
          firstResponse: t.sla.firstResponse
            ? {
                status: t.sla.firstResponse.status,
                progress: t.sla.firstResponse.progress,
                dueAt: t.sla.firstResponse.dueAt,
              }
            : null,
          resolution: t.sla.resolution
            ? {
                status: t.sla.resolution.status,
                progress: t.sla.resolution.progress,
                dueAt: t.sla.resolution.dueAt,
              }
            : null,
        }
      : null,
    url: `${appUrl}/tickets/${t.code}`,
  };
}

function ok(data: unknown, summary?: string): CallToolResult {
  const json = JSON.stringify(data, null, 2);
  return { content: [{ type: 'text', text: summary ? `${summary}\n\n${json}` : json }] };
}

async function guard(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    const text =
      error instanceof GoTrackError
        ? `Error ${error.status}${error.code ? ` (${error.code})` : ''}: ${error.message}`
        : `Error: ${(error as Error).message}`;
    return { isError: true, content: [{ type: 'text', text }] };
  }
}

/**
 * Herramientas de go-track para agentes. Cada una llama a la API pública con el token de la
 * persona: el agente ve y hace exactamente lo que ella podría, nunca más.
 */
export function registerTools(server: McpServer, { api, appUrl }: ToolContext): void {
  const me = () => unwrap(api.GET('/me'));
  const resolveAssignee = async (value: string | null | undefined) =>
    value === 'me' ? (await me()).id : value;

  server.registerTool(
    'search_tickets',
    {
      title: 'Buscar tickets',
      description:
        'Busca tickets por texto, estado, prioridad, proyecto, cliente o responsable. Solo devuelve lo que la persona puede ver.',
      inputSchema: {
        q: z.string().max(200).optional().describe('Texto a buscar en el título o el código'),
        status: z.array(z.enum(TICKET_STATUS)).optional(),
        priority: z.enum(PRIORITY).optional(),
        projectId: uuid.optional(),
        clientId: uuid.optional(),
        assignee: z.string().optional().describe('"me" o el ID de una persona'),
        slaAtRisk: z.boolean().optional().describe('Solo tickets con el SLA en riesgo o vencido'),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        const page = await unwrap(
          api.GET('/tickets', {
            params: {
              query: {
                q: args.q,
                status: args.status,
                priority: args.priority,
                projectId: args.projectId,
                clientId: args.clientId,
                assigneeId: (await resolveAssignee(args.assignee)) ?? undefined,
                slaAtRisk: args.slaAtRisk,
                limit: args.limit,
              },
            },
          }),
        );
        return ok(
          page.data.map((t) => brief(t, appUrl)),
          `${page.data.length} ticket(s)${page.nextCursor ? ' (hay más; afina la búsqueda)' : ''}.`,
        );
      }),
  );

  server.registerTool(
    'get_ticket',
    {
      title: 'Ver un ticket',
      description: 'Detalle de un ticket con su descripción, SLA y comentarios.',
      inputSchema: { ticket: ticketRef },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ ticket }) =>
      guard(async () => {
        const t = await unwrap(
          api.GET('/tickets/{ticketId}', { params: { path: { ticketId: ticket } } }),
        );
        const comments = await unwrap(
          api.GET('/tickets/{ticketId}/comments', { params: { path: { ticketId: t.id } } }),
        );
        return ok({
          ...brief(t, appUrl),
          description: t.description,
          module: t.module,
          requesterId: t.requesterId,
          createdAt: t.createdAt,
          comments: comments.data.map((c) => ({
            authorId: c.authorId,
            visibility: c.visibility,
            body: c.body,
            createdAt: c.createdAt,
          })),
        });
      }),
  );

  server.registerTool(
    'create_ticket',
    {
      title: 'Crear un ticket',
      description:
        'Crea un ticket en un proyecto. El SLA se calcula según el contrato y la prioridad.',
      inputSchema: {
        projectId: uuid,
        type: z.enum(TICKET_TYPE),
        priority: z.enum(PRIORITY),
        title: z.string().min(1).max(200),
        description: z.string().min(1).max(20000),
        module: z.string().max(100).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        const t = await unwrap(api.POST('/tickets', { body: args }));
        return ok(brief(t, appUrl), `Ticket ${t.code} creado.`);
      }),
  );

  server.registerTool(
    'update_ticket',
    {
      title: 'Actualizar un ticket',
      description:
        'Cambia el estado, la prioridad o el responsable de un ticket. Indica solo lo que cambia.',
      inputSchema: {
        ticket: ticketRef,
        status: z.enum(TICKET_STATUS).optional(),
        comment: z
          .string()
          .max(20000)
          .optional()
          .describe('Comentario público que acompaña el cambio de estado'),
        priority: z.enum(PRIORITY).optional(),
        assignee: z
          .string()
          .nullable()
          .optional()
          .describe('"me", el ID de una persona, o null para dejarlo sin responsable'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        if (!args.status && !args.priority && args.assignee === undefined) {
          return { isError: true, content: [{ type: 'text', text: 'Indica qué cambiar.' }] };
        }
        const path = { ticketId: args.ticket };
        let t: Ticket | undefined;
        if (args.priority) {
          t = await unwrap(
            api.PATCH('/tickets/{ticketId}', {
              params: { path },
              body: { priority: args.priority },
            }),
          );
        }
        if (args.assignee !== undefined) {
          t = await unwrap(
            api.POST('/tickets/{ticketId}/assign', {
              params: { path },
              body: { assigneeId: (await resolveAssignee(args.assignee)) ?? null },
            }),
          );
        }
        if (args.status) {
          t = await unwrap(
            api.POST('/tickets/{ticketId}/transition', {
              params: { path },
              body: { to: args.status, ...(args.comment ? { comment: args.comment } : {}) },
            }),
          );
        }
        return ok(brief(t!, appUrl), `Ticket ${t!.code} actualizado.`);
      }),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Comentar un ticket',
      description:
        'Agrega un comentario. Los internos solo los ve el equipo de Go; los públicos también el cliente.',
      inputSchema: {
        ticket: ticketRef,
        body: z.string().min(1).max(20000),
        internal: z.boolean().default(false),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ ticket, body, internal }) =>
      guard(async () => {
        const c = await unwrap(
          api.POST('/tickets/{ticketId}/comments', {
            params: { path: { ticketId: ticket } },
            body: { body, visibility: internal ? 'internal' : 'public' },
          }),
        );
        return ok({ id: c.id, visibility: c.visibility }, 'Comentario agregado.');
      }),
  );

  server.registerTool(
    'log_time',
    {
      title: 'Registrar horas',
      description:
        'Registra horas propias (en borrador) contra un ticket, una tarea o un proyecto. Indica horas o minutos.',
      inputSchema: {
        ticket: ticketRef.optional(),
        taskId: uuid.optional(),
        projectId: uuid.optional().describe('Obligatorio si no se indica ticket'),
        hours: z.number().positive().max(24).optional(),
        minutes: z.number().int().positive().max(1440).optional(),
        date: isoDate.optional().describe('Por defecto, hoy'),
        description: z.string().min(1).max(2000),
        billable: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        const minutes = args.minutes ?? (args.hours ? Math.round(args.hours * 60) : undefined);
        if (!minutes) {
          return { isError: true, content: [{ type: 'text', text: 'Indica hours o minutes.' }] };
        }
        let projectId = args.projectId;
        let ticketId: string | undefined;
        if (args.ticket) {
          const t = await unwrap(
            api.GET('/tickets/{ticketId}', { params: { path: { ticketId: args.ticket } } }),
          );
          projectId = t.projectId;
          ticketId = t.id;
        }
        if (!projectId) {
          return { isError: true, content: [{ type: 'text', text: 'Indica ticket o projectId.' }] };
        }
        const entry = await unwrap(
          api.POST('/time-entries', {
            body: {
              projectId,
              ticketId,
              taskId: args.taskId,
              date: args.date ?? new Date().toISOString().slice(0, 10),
              minutes,
              description: args.description,
              billable: args.billable,
            },
          }),
        );
        return ok(
          { id: entry.id, date: entry.date, minutes: entry.minutes, status: entry.status },
          `Registradas ${minutes} min en borrador. Se envían a aprobar desde la app.`,
        );
      }),
  );

  server.registerTool(
    'my_work',
    {
      title: 'Mi trabajo pendiente',
      description:
        'Lo pendiente de la persona: tickets abiertos asignados, tareas abiertas y horas en borrador o rechazadas.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      guard(async () => {
        const user = await me();
        const tickets = await unwrap(
          api.GET('/tickets', {
            params: { query: { assigneeId: user.id, status: [...OPEN_STATUS], limit: 50 } },
          }),
        );
        const projects = await unwrap(
          api.GET('/projects', { params: { query: { status: 'active', limit: 50 } } }),
        ).catch(() => ({ data: [] as Schema<'Project'>[] }));
        const tasks: unknown[] = [];
        for (const p of projects.data) {
          const list = await unwrap(
            api.GET('/projects/{projectId}/tasks', {
              params: { path: { projectId: p.id }, query: { assigneeId: user.id } },
            }),
          ).catch(() => ({ data: [] as Schema<'Task'>[] }));
          for (const t of list.data.filter((t) => t.status !== 'done')) {
            tasks.push({
              project: p.code,
              id: t.id,
              title: t.title,
              status: t.status,
              dueDate: t.dueDate,
            });
          }
        }
        const drafts = await unwrap(
          api.GET('/time-entries', { params: { query: { status: 'draft', limit: 100 } } }),
        );
        const rejected = await unwrap(
          api.GET('/time-entries', { params: { query: { status: 'rejected', limit: 100 } } }),
        );
        return ok({
          tickets: tickets.data.map((t) => brief(t, appUrl)),
          tasks,
          time: {
            draftMinutes: drafts.totalMinutes,
            rejected: rejected.data.map((e) => ({
              id: e.id,
              date: e.date,
              minutes: e.minutes,
              reason: e.rejectionReason,
            })),
          },
        });
      }),
  );

  server.registerTool(
    'list_projects',
    {
      title: 'Listar proyectos',
      description: 'Proyectos visibles para la persona, para obtener su ID.',
      inputSchema: {
        q: z.string().max(200).optional().describe('Texto a buscar en el código o el nombre'),
        clientId: uuid.optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        const page = await unwrap(
          api.GET('/projects', {
            params: { query: { q: args.q, clientId: args.clientId, limit: 50 } },
          }),
        );
        return ok(
          page.data.map((p) => ({
            id: p.id,
            code: p.code,
            name: p.name,
            status: p.status,
            health: p.health,
          })),
        );
      }),
  );

  server.registerTool(
    'project_status',
    {
      title: 'Estado de un proyecto',
      description:
        'Resumen de un proyecto: avance de tareas y entregables, tickets abiertos y en riesgo, horas contra la bolsa y, si la persona puede verlo, rentabilidad.',
      inputSchema: { projectId: uuid },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ projectId }) =>
      guard(async () => {
        const path = { projectId };
        const project = await unwrap(api.GET('/projects/{projectId}', { params: { path } }));
        const summary = await unwrap(
          api.GET('/projects/{projectId}/summary', { params: { path } }),
        );
        const financials = await unwrap(
          api.GET('/projects/{projectId}/financials', { params: { path } }),
        ).catch(() => null);
        return ok({
          project: {
            code: project.code,
            name: project.name,
            status: project.status,
            health: project.health,
            healthNote: project.healthNote,
            startDate: project.startDate,
            endDate: project.endDate,
          },
          ...summary,
          financials,
        });
      }),
  );

  server.registerTool(
    'sla_at_risk',
    {
      title: 'Tickets con SLA en riesgo',
      description: 'Tickets abiertos con el SLA al 75 % o más, o vencido.',
      inputSchema: { projectId: uuid.optional(), clientId: uuid.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () => {
        const page = await unwrap(
          api.GET('/tickets', {
            params: { query: { ...args, slaAtRisk: true, status: [...OPEN_STATUS], limit: 50 } },
          }),
        );
        return ok(
          page.data.map((t) => brief(t, appUrl)),
          `${page.data.length} ticket(s) en riesgo.`,
        );
      }),
  );

  server.registerTool(
    'hours_report',
    {
      title: 'Informe de horas',
      description: 'Horas por proyecto, persona o cliente en un periodo, según los permisos.',
      inputSchema: {
        from: isoDate,
        to: isoDate,
        groupBy: z.enum(['project', 'user', 'client']).default('project'),
        projectId: uuid.optional(),
        clientId: uuid.optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      guard(async () => ok(await unwrap(api.GET('/reports/hours', { params: { query: args } })))),
  );
}
