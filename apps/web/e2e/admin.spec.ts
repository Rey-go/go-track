import { expect, type Page, test } from '@playwright/test';
import { api, expectNoPageErrors, RUN, signIn, USERS } from './helpers';

// Alta completa desde la web: cliente → contrato → SLA → proyecto → equipo → tarea.
test.describe.configure({ mode: 'serial' });

const clientCode = `E2E${RUN}`;
const clientName = `Cliente de prueba ${RUN}`;
const contractName = `Soporte AMS ${RUN}`;
const projectCode = `E2E-${RUN}`;
const projectName = `Implementación IBP ${RUN}`;
const taskTitle = `Configurar planning area ${RUN}`;

let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await signIn(browser, USERS.admin);
});
test.afterAll(async () => {
  await page.context().close();
});

async function pick(select: ReturnType<Page['getByLabel']>, text: string) {
  const value = await select.locator('option', { hasText: text }).getAttribute('value');
  await select.selectOption(value!);
}

test('crea un cliente', async () => {
  await page.goto('/admin/clientes');
  await page.getByRole('button', { name: 'Nuevo cliente' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: /^Código/ }).fill(clientCode.toLowerCase());
  await expect(dialog.getByRole('textbox', { name: /^Código/ })).toHaveValue(clientCode);
  await dialog.getByLabel('Nombre').fill(clientName);
  await dialog.getByRole('button', { name: 'Crear cliente' }).click();
  await page.waitForURL(/\/admin\/clientes\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: clientName })).toBeVisible();
});

test('agrega un contrato y define su SLA', async () => {
  await page.getByRole('button', { name: 'Contrato', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: /^Código/ }).fill(`AMS-${RUN}`);
  await dialog.getByLabel('Nombre').fill(contractName);
  await dialog.getByRole('button', { name: 'Crear contrato' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: new RegExp(contractName) }).click();
  const p1 = page.locator('tr', { has: page.getByLabel('Primera respuesta P1') });
  await p1.locator('input[type=checkbox]').first().check();
  await page.getByLabel('Primera respuesta P1').fill('1');
  await page.getByLabel('Resolución P1').fill('8');
  await page.getByLabel('Horario hábil P1').uncheck();
  await page.getByRole('button', { name: 'Guardar SLA' }).click();

  // Verifica en la API lo que quedó guardado.
  await expect
    .poll(async () => {
      const clients = await api<{ data: { id: string; code: string }[] }>(
        USERS.admin,
        'GET',
        '/clients?limit=100',
      );
      const client = clients.data.find((c) => c.code === clientCode)!;
      const contracts = await api<{ data: { id: string }[] }>(
        USERS.admin,
        'GET',
        `/clients/${client.id}/contracts`,
      );
      const sla = await api<{ data: Record<string, unknown>[] }>(
        USERS.admin,
        'GET',
        `/contracts/${contracts.data[0]!.id}/sla-policies`,
      );
      return sla.data.find((x) => x.priority === 'P1');
    })
    .toMatchObject({ firstResponseMinutes: 60, resolutionMinutes: 480, businessHoursOnly: false });
});

test('crea un proyecto con ese contrato', async () => {
  await page.goto('/proyectos');
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  const dialog = page.getByRole('dialog');
  await pick(dialog.getByLabel('Cliente'), clientName);
  await pick(dialog.getByLabel('Contrato'), contractName);
  await dialog.getByRole('textbox', { name: /^Código/ }).fill(projectCode);
  await dialog.getByLabel('Nombre', { exact: true }).fill(projectName);
  await dialog.getByRole('button', { name: 'Crear proyecto' }).click();
  await page.waitForURL(/\/proyectos\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: projectName })).toBeVisible();
});

test('arma el equipo', async () => {
  await page.getByRole('tab', { name: 'Equipo' }).click();
  await page.getByRole('button', { name: 'Editar equipo' }).click();
  const dialog = page.getByRole('dialog');
  for (const name of ['Carla Rojas', 'Ana Pérez']) {
    await pick(dialog.getByLabel('Agregar persona'), name);
    await dialog.getByRole('button', { name: 'Agregar', exact: true }).click();
  }
  await expect(dialog.getByLabel('Rol de Carla Rojas')).toHaveValue('pm');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Ana Pérez').first()).toBeVisible();
  await expect(page.getByText('Carla Rojas').first()).toBeVisible();
});

test('agrega una fase y una tarea al plan', async () => {
  await page.getByRole('tab', { name: 'Resumen' }).click();
  await page.getByRole('button', { name: 'Agregar fase o tarea' }).click();
  const dialog = page.getByRole('dialog');
  // Sin fases, el diálogo parte creando una fase.
  await dialog.getByLabel('Nombre de la fase').fill('Realize');
  await dialog.getByRole('button', { name: 'Agregar fase' }).click();
  await dialog.getByRole('button', { name: 'Tarea', exact: true }).click();
  await dialog.getByLabel('Tarea', { exact: true }).fill(taskTitle);
  await pick(dialog.getByLabel('Fase'), 'Realize');
  await pick(dialog.getByLabel('Responsable'), 'Ana Pérez');
  await dialog.getByLabel('Estimado').fill('20h');
  await dialog.getByRole('button', { name: 'Agregar tarea' }).click();
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await expect(page.getByText(taskTitle)).toBeVisible();
  expectNoPageErrors(page);
});

test('la consultora ve el proyecto nuevo y su tarea', async ({ browser }) => {
  const ana = await signIn(browser, USERS.ana);
  await ana.goto('/proyectos');
  // La lista muestra los activos por defecto; el proyecto nuevo está planificado.
  await ana.getByLabel('Estado').selectOption('');
  await ana.getByText(projectName).click();
  await expect(ana.getByText(taskTitle)).toBeVisible();
  await ana.context().close();
});
