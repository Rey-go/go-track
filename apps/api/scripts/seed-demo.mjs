// Carga datos de demostración usando solo la API (API First), con tokens de dev-auth.mjs.
//
//   node apps/api/scripts/seed-demo.mjs
//
// Requiere: la API en API_URL (por defecto http://localhost:3000), dev-auth.mjs en marcha y
// BOOTSTRAP_SUPER_ADMIN_EMAILS con el correo de ADMIN_EMAIL. Pensado para una base vacía.
const API = (process.env.API_URL ?? 'http://localhost:3000') + '/api/v1';
const AUTH = process.env.DEV_AUTH_URL ?? 'http://localhost:3999';
const DOMAIN = process.env.DEMO_DOMAIN ?? 'go-scm.com';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? `admin@${DOMAIN}`;

const tokens = new Map();
async function token(email, name) {
  if (!tokens.has(email)) {
    const res = await fetch(
      `${AUTH}/token?email=${encodeURIComponent(email)}&name=${encodeURIComponent(name ?? '')}`,
    );
    tokens.set(email, await res.text());
  }
  return tokens.get(email);
}

async function call(who, method, path, body, headers = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${await token(who.email, who.name)}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`);
  return data;
}

function day(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}
/** Días hábiles hacia atrás desde hoy (sin contar hoy). */
function workdays(n) {
  const out = [];
  for (let i = 1; out.length < n; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const admin = { email: ADMIN_EMAIL, name: 'Administración Go' };
const people = {
  dm: { email: `rodrigo.diaz@${DOMAIN}`, name: 'Rodrigo Díaz', roles: ['delivery_manager'] },
  pm: { email: `carla.rojas@${DOMAIN}`, name: 'Carla Rojas', roles: ['project_manager'] },
  ana: { email: `ana.perez@${DOMAIN}`, name: 'Ana Pérez', roles: ['consultant'] },
  luis: { email: `luis.soto@${DOMAIN}`, name: 'Luis Soto', roles: ['consultant', 'support_agent'] },
  fin: { email: `marta.vega@${DOMAIN}`, name: 'Marta Vega', roles: ['finance'] },
  cli: { email: `jorge.mella@${DOMAIN}`, name: 'Jorge Mella (Andes Foods)', roles: ['client'] },
};

console.log('→ Administrador');
await call(admin, 'GET', '/me');

console.log('→ Personas');
for (const p of Object.values(people)) {
  const invited = await call(
    admin,
    'POST',
    '/users',
    { email: p.email, displayName: p.name, roles: p.roles },
    { 'idempotency-key': `seed-${p.email}` },
  );
  await call(p, 'GET', '/me');
  p.id = invited.id;
}
const { dm, pm, ana, luis, fin, cli } = people;

console.log('→ Clientes, contratos y SLA');
const andes = await call(admin, 'POST', '/clients', {
  code: 'andes',
  name: 'Andes Foods S.A.',
  country: 'CL',
  timezone: 'America/Santiago',
  businessHours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
});
const pacifico = await call(admin, 'POST', '/clients', {
  code: 'pacifico',
  name: 'Minera del Pacífico',
  country: 'PE',
  timezone: 'America/Lima',
  businessHours: { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' },
});
for (const c of [andes, pacifico])
  await call(admin, 'PUT', `/clients/${c.id}/managers`, { userIds: [dm.id] });

const ams = await call(dm, 'POST', `/clients/${andes.id}/contracts`, {
  code: 'andes-ams',
  name: 'Soporte AMS IBP',
  type: 'hour_bank',
  startDate: '2026-01-01',
  currency: 'USD',
  hourBank: 120,
});
const fixed = await call(dm, 'POST', `/clients/${pacifico.id}/contracts`, {
  code: 'pac-impl',
  name: 'Implementación S&OP',
  type: 'fixed_price',
  startDate: '2026-09-01',
  currency: 'USD',
});
const policies = [
  { priority: 'P1', firstResponseMinutes: 30, resolutionMinutes: 240, businessHoursOnly: false },
  { priority: 'P2', firstResponseMinutes: 120, resolutionMinutes: 960, businessHoursOnly: true },
  { priority: 'P3', firstResponseMinutes: 480, resolutionMinutes: 2400, businessHoursOnly: true },
  { priority: 'P4', firstResponseMinutes: 960, resolutionMinutes: 4800, businessHoursOnly: true },
];
for (const c of [ams, fixed])
  await call(dm, 'PUT', `/contracts/${c.id}/sla-policies`, { policies });

console.log('→ Proyectos y equipos');
const pAms = await call(dm, 'POST', '/projects', {
  clientId: andes.id,
  contractId: ams.id,
  code: 'AND-AMS',
  name: 'Soporte IBP Andes Foods',
  description: 'Soporte evolutivo y correctivo de SAP IBP (Demand, Supply, S&OP).',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
});
const pImpl = await call(dm, 'POST', '/projects', {
  clientId: pacifico.id,
  contractId: fixed.id,
  code: 'PAC-SOP',
  name: 'Implementación S&OP Minera del Pacífico',
  description: 'Implementación de SAP IBP S&OP con integración CPI a S/4HANA.',
  methodology: 'sap_activate',
  startDate: '2026-09-01',
  endDate: '2027-03-31',
});
for (const p of [pAms, pImpl]) await call(dm, 'PATCH', `/projects/${p.id}`, { status: 'active' });
await call(dm, 'PATCH', `/projects/${pImpl.id}`, {
  health: 'yellow',
  healthNote: 'Integración CPI con 1 semana de atraso',
});
await call(dm, 'PUT', `/projects/${pAms.id}/members`, {
  members: [
    { userId: pm.id, role: 'pm', allocationPct: 30 },
    { userId: ana.id, role: 'consultant', allocationPct: 50 },
    { userId: luis.id, role: 'support', allocationPct: 100 },
    { userId: cli.id, role: 'client' },
  ],
});
await call(dm, 'PUT', `/projects/${pImpl.id}/members`, {
  members: [
    { userId: pm.id, role: 'pm', allocationPct: 70 },
    { userId: ana.id, role: 'consultant', allocationPct: 50 },
  ],
});

console.log('→ Plan de trabajo');
const phases = {};
for (const [i, name] of ['Prepare', 'Explore', 'Realize', 'Deploy'].entries()) {
  phases[name] = await call(dm, 'POST', `/projects/${pImpl.id}/phases`, { name, position: i + 1 });
}
const tasks = [
  ['Prepare', 'Kick-off y plan de proyecto', pm, -80, true, 'done'],
  ['Explore', 'Talleres de diseño S&OP', ana, -40, false, 'done'],
  ['Explore', 'Business Blueprint S&OP', ana, -20, true, 'done'],
  ['Realize', 'Configuración de planning areas', ana, 5, false, 'in_progress'],
  ['Realize', 'Integración CPI con S/4HANA', luis, -3, false, 'blocked'],
  ['Realize', 'Pruebas integrales (UAT)', pm, 30, true, 'todo'],
  ['Deploy', 'Cutover y go-live', pm, 90, true, 'todo'],
];
const taskIds = {};
for (const [phase, title, who, due, deliverable, status] of tasks) {
  const t = await call(dm, 'POST', `/projects/${pImpl.id}/tasks`, {
    phaseId: phases[phase].id,
    title,
    assigneeId: who.id === luis.id ? ana.id : who.id,
    dueDate: day(due),
    deliverable,
    estimateMinutes: 1200,
  });
  taskIds[title] = t.id;
  if (status !== 'todo') await call(dm, 'PATCH', `/tasks/${t.id}`, { status });
}

console.log('→ Tickets');
const tickets = [
  [
    cli,
    'P1',
    'incident',
    'Job de liberación del plan de demanda falla desde la madrugada',
    'IBP Demand',
    luis,
    'in_progress',
  ],
  [
    cli,
    'P2',
    'incident',
    'Pronóstico estadístico no considera promociones de diciembre',
    'IBP Demand',
    ana,
    'assigned',
  ],
  [
    cli,
    'P3',
    'request',
    'Agregar key figure de inventario en tránsito al planning view',
    'IBP Supply',
    null,
    'new',
  ],
  [
    cli,
    'P3',
    'question',
    '¿Cómo exportar el consenso S&OP a Excel con filtros por familia?',
    'IBP S&OP',
    luis,
    'waiting_customer',
  ],
  [
    cli,
    'P4',
    'change',
    'Cambiar nombre de versión "Upside" a "Optimista"',
    'IBP S&OP',
    ana,
    'resolved',
  ],
  [
    pm,
    'P2',
    'defect',
    'Integración CPI rechaza materiales sin unidad base',
    'CPI',
    luis,
    'in_progress',
  ],
];
const created = [];
for (const [who, priority, type, title, module, assignee, status] of tickets) {
  const t = await call(
    who,
    'POST',
    '/tickets',
    {
      projectId: pAms.id,
      priority,
      type,
      title,
      module,
      description: `${title}.\n\nDetectado por el equipo de planificación. Adjuntamos detalle en el comentario.`,
    },
    { 'idempotency-key': `seed-${title}` },
  );
  if (assignee) await call(pm, 'POST', `/tickets/${t.id}/assign`, { assigneeId: assignee.id });
  if (status !== 'new' && status !== 'assigned') {
    const actor = assignee ?? pm;
    if (status === 'resolved')
      await call(actor, 'POST', `/tickets/${t.id}/transition`, { to: 'in_progress' });
    await call(actor, 'POST', `/tickets/${t.id}/transition`, { to: status });
  }
  created.push(t);
}
await call(luis, 'POST', `/tickets/${created[0].id}/comments`, {
  body: 'Revisando el log del job: falla por un bloqueo en la tabla de staging. Reintento a las 10:30.',
});
await call(cli, 'POST', `/tickets/${created[0].id}/comments`, {
  body: 'Gracias, el equipo comercial necesita el plan antes del mediodía.',
});
await call(luis, 'POST', `/tickets/${created[0].id}/comments`, {
  body: `Escalo con @${ana.email} por si hay que ajustar el job.`,
  visibility: 'internal',
});

console.log('→ Horas');
const days = workdays(8);
const logs = [
  [ana, pAms, created[1], 120, 'Análisis del modelo estadístico'],
  [ana, pImpl, null, 360, 'Configuración planning area S&OP'],
  [luis, pAms, created[0], 180, 'Diagnóstico job de liberación'],
  [luis, pAms, created[5], 240, 'Ajuste mapping CPI materiales'],
  [ana, pImpl, null, 300, 'Taller de validación con usuarios clave'],
  [luis, pAms, null, 120, 'Monitoreo de jobs nocturnos'],
];
for (const [i, d] of days.entries()) {
  for (const [who, project, ticket, minutes, description] of logs.slice(i % 3, (i % 3) + 3)) {
    await call(who, 'POST', '/time-entries', {
      projectId: project.id,
      ...(ticket ? { ticketId: ticket.id } : {}),
      date: d,
      minutes,
      description,
      billable: true,
    });
  }
}
for (const who of [ana, luis])
  await call(who, 'POST', '/time-entries/submit', { from: days.at(-1), to: days[3] });
const submitted = await call(pm, 'GET', `/time-entries?userId=all&status=submitted&limit=100`);
const older = submitted.data.filter((e) => e.date < days[5]).map((e) => e.id);
if (older.length)
  await call(pm, 'POST', '/time-entries/decide', { ids: older, decision: 'approve' });

console.log('→ Tarifas, costos, hitos y facturas');
await call(fin, 'PUT', `/projects/${pAms.id}/rates`, {
  rates: [{ userId: null, hourlyRate: '85.00', validFrom: '2026-01-01' }],
});
for (const [who, cost] of [
  [ana, '38.00'],
  [luis, '32.00'],
  [pm, '45.00'],
]) {
  await call(fin, 'PUT', `/users/${who.id}/costs`, {
    costs: [{ hourlyCost: cost, currency: 'USD', validFrom: '2026-01-01' }],
  });
}
const milestones = [
  ['Firma del contrato (30 %)', '36000.00', -95, 'paid'],
  ['Blueprint aprobado (30 %)', '36000.00', -20, 'invoiced'],
  ['UAT aprobado (20 %)', '24000.00', 30, 'planned'],
  ['Go-live (20 %)', '24000.00', 90, 'planned'],
];
for (const [i, [name, amount, due, target]] of milestones.entries()) {
  const m = await call(fin, 'POST', `/projects/${pImpl.id}/billing-milestones`, {
    name,
    amount,
    dueDate: day(due),
  });
  if (target === 'planned') continue;
  await call(fin, 'PATCH', `/billing-milestones/${m.id}`, { status: 'ready' });
  const inv = await call(
    fin,
    'POST',
    '/invoices',
    {
      projectId: pImpl.id,
      number: `F-10${20 + i}`,
      issueDate: day(due),
      dueDate: day(due + 30),
      milestoneIds: [m.id],
    },
    { 'idempotency-key': `seed-inv-${i}` },
  );
  if (target === 'paid') {
    await call(
      fin,
      'POST',
      `/invoices/${inv.id}/payments`,
      { amount, paidOn: day(due + 25), method: 'transfer', reference: 'TRX-88213' },
      { 'idempotency-key': `seed-pay-${i}` },
    );
  }
}
const amsInv = await call(
  fin,
  'POST',
  '/invoices',
  {
    projectId: pAms.id,
    number: 'F-1019',
    issueDate: day(-50),
    dueDate: day(-20),
    amount: '10200.00',
    notes: 'Bolsa de horas octubre.',
  },
  { 'idempotency-key': 'seed-inv-ams' },
);
await call(
  fin,
  'POST',
  `/invoices/${amsInv.id}/payments`,
  { amount: '5000.00', paidOn: day(-15), method: 'transfer' },
  { 'idempotency-key': 'seed-pay-ams' },
);

console.log('\nListo. Usuarios de demostración:');
for (const p of [admin, ...Object.values(people)]) console.log(`  ${p.email}`);
