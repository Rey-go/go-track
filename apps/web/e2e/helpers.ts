import { type Browser, type Page, expect } from '@playwright/test';

export const AUTH = process.env.DEV_AUTH_URL ?? 'http://localhost:3999';
export const API = (process.env.API_URL ?? 'http://localhost:3000') + '/api/v1';

export const USERS = {
  admin: 'admin@go-scm.com',
  dm: 'rodrigo.diaz@go-scm.com',
  pm: 'carla.rojas@go-scm.com',
  ana: 'ana.perez@go-scm.com',
  luis: 'luis.soto@go-scm.com',
  finance: 'marta.vega@go-scm.com',
  client: 'jorge.mella@go-scm.com',
} as const;

export async function tokenFor(email: string): Promise<string> {
  const res = await fetch(`${AUTH}/token?email=${encodeURIComponent(email)}`);
  if (!res.ok) throw new Error(`dev-auth respondió ${res.status}`);
  return res.text();
}

/** Llama a la API como una persona (para preparar datos o verificar resultados). */
export async function api<T = unknown>(
  email: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${await tokenFor(email)}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** Abre una página nueva con la sesión de esa persona (modo dev: token en sessionStorage). */
export async function signIn(browser: Browser, email: string, mobile = false): Promise<Page> {
  const token = await tokenFor(email);
  const context = await browser.newContext({
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:3001',
    locale: 'es-CL',
    timezoneId: 'America/Santiago',
    ...(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1366, height: 900 } }),
  });
  await context.addInitScript((t) => sessionStorage.setItem('go-track.dev-token', t), token);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { pageErrors: string[] }).pageErrors = errors;
  return page;
}

/** Verifica que la página no tuvo errores de JavaScript. */
export function expectNoPageErrors(page: Page) {
  expect((page as Page & { pageErrors?: string[] }).pageErrors ?? []).toEqual([]);
}

/** Sufijo único por ejecución, para crear datos sin chocar con corridas anteriores. */
export const RUN = Date.now().toString(36).slice(-5).toUpperCase();
