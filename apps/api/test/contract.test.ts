import { ALL_PERMISSIONS, ROLE_KEYS } from '@go-track/auth';
import { loadOpenApi } from '@go-track/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness } from './harness.js';

/** Garantías de API First: el contrato y la implementación no pueden separarse. */
describe('contrato OpenAPI', () => {
  const h = new Harness();
  beforeAll(() => h.start());
  afterAll(() => h.stop());

  const schemas = (loadOpenApi().components as { schemas: Record<string, { enum?: string[] }> })
    .schemas;

  it('los roles del contrato son exactamente los de la plataforma', () => {
    expect(schemas.RoleKey!.enum).toEqual([...ROLE_KEYS]);
  });

  it('los permisos del contrato son exactamente los de la plataforma', () => {
    expect([...schemas.Permission!.enum!].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('cada operación del contrato está implementada y protegida según el contrato', async () => {
    const operations = h.contract.listOperations();
    expect(operations.length).toBeGreaterThan(0);

    for (const op of operations) {
      const url = op.path.replace(/\{[^}]+\}/g, '0190f0f0-0000-7000-8000-000000000000');
      const res = await h.request(op.method as 'GET', url, op.method === 'GET' ? {} : { body: {} });
      // 404 aquí significaría que la ruta no existe: el contrato promete algo que la API no tiene.
      if (op.isPublic) {
        // Una ruta pública puede rechazar por otros motivos (por ejemplo, la firma de un webhook),
        // pero nunca por falta de token.
        expect(res.body?.code, `${op.operationId} debería ser pública`).not.toBe('unauthorized');
        expect(res.status, `${op.operationId} no está implementada`).not.toBe(404);
      } else {
        expect(res.status, `${op.operationId} debería exigir autenticación`).toBe(401);
      }
    }
  });

  it('la validación de respuestas detecta lo que no cumple el contrato', () => {
    expect(
      h.contract.validateResponse('getHealth', 200, {
        status: 'ok',
        version: '1',
        checks: { database: 'ok' },
      }),
    ).toEqual([]);
    expect(h.contract.validateResponse('getHealth', 200, { status: 'excelente' })).not.toEqual([]);
    expect(h.contract.validateResponse('getHealth', 418, {})).not.toEqual([]);
  });

  it('la salud del servicio responde sin autenticación y cumple el contrato', async () => {
    const res = await h.request('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', checks: { database: 'ok' } });
    h.expectContract('getHealth', res);
  });

  it('las rutas que no existen responden 404 en formato problem+json', async () => {
    const res = await h.request('GET', '/no-existe');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body.code).toBe('not_found');
  });
});
