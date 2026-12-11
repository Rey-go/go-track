/**
 * Catálogo de permisos de go-track.
 *
 * Cada permiso es una acción sobre un recurso. Los roles agrupan permisos y
 * definen el alcance (scope) con que se conceden. Agregar un permiso aquí no
 * concede nada: hay que asignarlo explícitamente a un rol en `roles.ts`.
 */
export const PERMISSIONS = {
  // Usuarios y accesos
  'users:read': 'Ver el directorio de usuarios',
  'users:manage': 'Invitar, habilitar, suspender y desactivar usuarios',
  'roles:assign': 'Asignar roles a usuarios',

  // Clientes, contratos y SLA
  'clients:read': 'Ver clientes y contratos',
  'clients:manage': 'Crear y editar clientes y contratos',
  'sla:read': 'Ver políticas de SLA',
  'sla:manage': 'Configurar políticas de SLA',

  // Proyectos
  'projects:create': 'Crear proyectos',
  'projects:read': 'Ver proyectos',
  'projects:manage': 'Editar proyectos, fases y tareas',

  // Tickets
  'tickets:create': 'Crear tickets',
  'tickets:read': 'Ver tickets',
  'tickets:assign': 'Asignar y priorizar tickets',
  'tickets:work': 'Atender tickets: comentar y cambiar estado',
  'tickets:read-internal': 'Ver comentarios internos de tickets',

  // Horas
  'time:log': 'Registrar horas propias',
  'time:read-team': 'Ver el detalle de horas del equipo',
  'time:read-summary': 'Ver el resumen de horas consumidas contra la bolsa',
  'time:approve': 'Aprobar o rechazar horas',

  // Finanzas
  'rates:read': 'Ver tarifas, costos y montos',
  'billing:read': 'Ver hitos de pago y facturas',
  'billing:manage': 'Gestionar hitos de pago y facturas',
  'payments:record': 'Registrar pagos recibidos',
  'reports:profitability': 'Ver informes de rentabilidad',

  // Auditoría
  'audit:read': 'Ver la auditoría',
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

/**
 * Alcance con que se concede un permiso, de menor a mayor:
 * - own: solo los registros propios
 * - project: los proyectos donde la persona es miembro
 * - client: los clientes asignados (y todos sus proyectos)
 * - global: toda la plataforma
 */
export const SCOPES = ['own', 'project', 'client', 'global'] as const;

export type Scope = (typeof SCOPES)[number];

export function scopeRank(scope: Scope): number {
  return SCOPES.indexOf(scope);
}

export function widestScope(a: Scope, b: Scope): Scope {
  return scopeRank(a) >= scopeRank(b) ? a : b;
}
