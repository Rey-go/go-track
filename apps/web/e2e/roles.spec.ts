import { expect, test } from '@playwright/test';
import { signIn, USERS } from './helpers';

// Cada rol ve solo su parte del menú (la API aplica los mismos permisos).
const ALL = [
  'Tickets',
  'Proyectos',
  'Mis horas',
  'Aprobar horas',
  'Facturación',
  'Informes',
  'Clientes',
  'Costos',
  'Usuarios',
];

const CASES: [string, string, string[]][] = [
  ['Super Admin', USERS.admin, ALL],
  ['Consultora', USERS.ana, ['Tickets', 'Proyectos', 'Mis horas']],
  ['Finanzas', USERS.finance, ['Proyectos', 'Facturación', 'Informes', 'Costos']],
  ['Cliente', USERS.client, ['Tickets', 'Proyectos']],
];

for (const [role, email, visible] of CASES) {
  test(`menú de ${role}`, async ({ browser }) => {
    const page = await signIn(browser, email);
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav.getByRole('link', { name: 'Inicio' })).toBeVisible();
    for (const label of ALL) {
      await expect(
        nav.getByRole('link', { name: label, exact: true }),
        `${role} ${visible.includes(label) ? 've' : 'no ve'} "${label}"`,
      ).toHaveCount(visible.includes(label) ? 1 : 0);
    }
    await page.context().close();
  });
}

test('el cliente no ve datos internos de un ticket', async ({ browser }) => {
  const page = await signIn(browser, USERS.client);
  await page.goto('/tickets');
  await page
    .getByRole('link', { name: /GT-\d+/ })
    .first()
    .click();
  await page.waitForURL(/\/tickets\/GT-\d+$/);
  await expect(page.getByRole('button', { name: 'Tomar ticket' })).toHaveCount(0);
  await expect(page.getByText('Nota interna')).toHaveCount(0);
  await page.context().close();
});
