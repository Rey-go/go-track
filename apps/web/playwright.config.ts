import { defineConfig } from '@playwright/test';

// Pruebas de punta a punta de la web contra la API real, con el "Entra local" de desarrollo
// (apps/api/scripts/dev-auth.mjs) y datos de demostración. Ver docs/DESARROLLO.md.
//
// Levanta lo que no esté corriendo: dev-auth (3999), API (3000, compilada) y web (3001, modo dev).
// La base es E2E_DATABASE_URL (por defecto gotrack_e2e); la API aplica las migraciones al partir.

const DB = process.env.E2E_DATABASE_URL ?? 'postgres://gotrack:gotrack@localhost:5432/gotrack_e2e';
const WEB = process.env.E2E_WEB_URL ?? 'http://localhost:3001';
const CI = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  // Los flujos comparten la misma base: se ejecutan en orden.
  workers: 1,
  fullyParallel: false,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    locale: 'es-CL',
    timezoneId: 'America/Santiago',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node ../api/scripts/dev-auth.mjs',
      url: 'http://localhost:3999/jwks.json',
      reuseExistingServer: true,
    },
    {
      command: 'node ../api/dist/main.js',
      url: 'http://localhost:3000/api/v1/health',
      reuseExistingServer: true,
      timeout: 60_000,
      env: {
        DATABASE_URL: DB,
        MIGRATE_ON_START: 'true',
        PORT: '3000',
        LOG_LEVEL: 'warn',
        ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
        ENTRA_API_AUDIENCE: 'api://go-track',
        ENTRA_JWKS_URI: 'http://localhost:3999/jwks.json',
        ALLOWED_EMAIL_DOMAINS: 'go-scm.com',
        BOOTSTRAP_SUPER_ADMIN_EMAILS: 'admin@go-scm.com',
        APP_URL: WEB,
      },
    },
    {
      command: 'pnpm exec next dev -p 3001',
      url: `${WEB}/manifest.webmanifest`,
      reuseExistingServer: true,
      timeout: 180_000,
      env: { NEXT_PUBLIC_AUTH_MODE: 'dev', API_URL: 'http://localhost:3000' },
    },
  ],
});
