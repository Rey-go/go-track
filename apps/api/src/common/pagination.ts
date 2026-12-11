import { Problem } from './problem.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El cursor es el ID (UUID v7, ordenable) del último elemento de la página, codificado. */
export function encodeCursor(id: string): string {
  return Buffer.from(id, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): string | undefined {
  if (!cursor) return undefined;
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!UUID.test(id)) {
    throw Problem.badRequest('El cursor no es válido', [
      { path: 'query.cursor', message: 'Cursor inválido' },
    ]);
  }
  return id;
}

export const DEFAULT_PAGE_SIZE = 50;
