import { expect, test } from '@playwright/test';
import { expectNoPageErrors, signIn, USERS } from './helpers';

test('en el teléfono se navega con la barra inferior', async ({ browser }) => {
  const page = await signIn(browser, USERS.luis, true);
  await page.goto('/');
  const bar = page.getByRole('navigation', { name: 'Accesos rápidos' });
  await expect(bar).toBeVisible();
  await bar.getByRole('link', { name: 'Tickets' }).click();
  await page.waitForURL(/\/tickets$/);
  await expect(page.getByRole('link', { name: /GT-\d+/ }).first()).toBeVisible();
  await bar.getByRole('link', { name: 'Avisos' }).click();
  await page.waitForURL(/\/notificaciones$/);
  // Sin desborde horizontal.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expectNoPageErrors(page);
  await page.context().close();
});

test('la app es instalable: manifiesto y service worker', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.length).toBeGreaterThan(0);
  const sw = await request.get('/sw.js');
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toContain('push');
});
