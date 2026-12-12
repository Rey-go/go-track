import { expect, test } from '@playwright/test';
import { expectNoPageErrors, RUN, signIn, USERS } from './helpers';

// Carga semanal de horas y su aprobación por la jefa de proyecto.
test.describe.configure({ mode: 'serial' });

const description = `Taller de diseño S&OP ${RUN}`;

test('una consultora carga horas y envía la semana', async ({ browser }) => {
  const page = await signIn(browser, USERS.ana);
  await page.goto('/horas');
  const form = page.locator('form', { has: page.getByLabel('Qué hiciste') });
  const project = form.getByLabel('Proyecto');
  await project.selectOption(
    (await project.locator('option', { hasText: 'AND-AMS' }).getAttribute('value'))!,
  );
  await form.getByLabel('Duración').fill('2h');
  await form.getByLabel('Qué hiciste').fill(description);
  await form.getByRole('button', { name: /Cargar 2 h/ }).click();
  await expect(page.getByText(description)).toBeVisible();

  await page.getByRole('button', { name: /Enviar semana/ }).click();
  await expect(page.getByRole('button', { name: /Enviar semana/ })).toBeDisabled();
  expectNoPageErrors(page);
  await page.context().close();
});

test('la jefa de proyecto aprueba las horas enviadas', async ({ browser }) => {
  const page = await signIn(browser, USERS.pm);
  await page.goto('/horas/aprobar');
  await expect(page.getByText(description)).toBeVisible();
  const person = page.locator('header label', { hasText: 'Ana Pérez' });
  await person.locator('input').check();
  await page.getByRole('button', { name: /^Aprobar \d/ }).click();
  await expect(page.getByText(description)).toHaveCount(0);
  expectNoPageErrors(page);
  await page.context().close();
});
