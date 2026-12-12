import { expect, test } from '@playwright/test';
import { expectNoPageErrors, RUN, signIn, USERS } from './helpers';

// Ciclo completo de un ticket: el cliente lo abre, soporte lo toma, carga horas y lo resuelve,
// y el cliente acepta la solución.
test.describe.configure({ mode: 'serial' });

let code = '';
const title = `Error al publicar el plan de supply ${RUN}`;

test('el cliente crea un ticket y comenta', async ({ browser }) => {
  const page = await signIn(browser, USERS.client);
  await page.goto('/tickets/nuevo');
  await page.getByLabel('Título').fill(title);
  await page.getByLabel('Descripción').fill('Desde hoy el botón publicar no responde.');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
  await page.waitForURL(/\/tickets\/GT-\d+$/);
  code = page.url().split('/').pop()!;
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  await page.getByLabel('Comentario').fill('Adjunto captura más tarde.');
  await page.getByRole('button', { name: 'Comentar' }).click();
  await expect(page.getByText('Adjunto captura más tarde.')).toBeVisible();

  // El cliente no ve las acciones internas.
  await expect(page.getByRole('button', { name: 'Tomar ticket' })).toHaveCount(0);
  expectNoPageErrors(page);
  await page.context().close();
});

test('soporte toma el ticket, carga horas y lo resuelve', async ({ browser }) => {
  const page = await signIn(browser, USERS.luis);
  await page.goto(`/tickets/${code}`);
  await page.getByRole('button', { name: 'Tomar ticket' }).click();
  await expect(page.getByRole('button', { name: 'Tomar ticket' })).toHaveCount(0);

  await page.getByLabel('Duración').fill('1h30');
  await page.getByRole('button', { name: /Cargar 1 h 30 min/ }).click();
  await expect(page.getByText(/Cargadas 1 h 30 min/)).toBeVisible();

  await page.getByRole('button', { name: 'Pasar a "Resuelto"' }).click();
  await expect(page.getByText('Resuelto', { exact: true }).first()).toBeVisible();
  expectNoPageErrors(page);
  await page.context().close();
});

test('el cliente acepta la solución y el ticket queda cerrado', async ({ browser }) => {
  const page = await signIn(browser, USERS.client);
  await page.goto(`/tickets/${code}`);
  await page.getByRole('button', { name: 'Aceptar solución y cerrar' }).first().click();
  await expect(page.getByRole('button', { name: 'Reabrir' }).first()).toBeVisible();
  await expect(page.getByText('Cerrado', { exact: true }).first()).toBeVisible();
  expectNoPageErrors(page);
  await page.context().close();
});

test('el ticket aparece en la lista con su estado', async ({ browser }) => {
  const page = await signIn(browser, USERS.dm);
  await page.goto('/tickets');
  await page.getByRole('tab', { name: 'Todos' }).click();
  await page.getByLabel('Buscar').fill(code);
  const row = page.getByRole('link', { name: new RegExp(code) });
  await expect(row).toContainText(title);
  await expect(row).toContainText('Cerrado');
  await page.context().close();
});
