import { Problem } from './problem.js';

/** ETag a partir de la versión del registro. */
export function etagOf(row: { version: number }): string {
  return `"${row.version}"`;
}

/** Verifica If-Match; lanza 412 si el recurso cambió. */
export function checkIfMatch(row: { version: number }, ifMatch: string | undefined): void {
  if (!ifMatch || ifMatch.trim() === '*') return;
  const accepted = ifMatch.split(',').map((tag) => tag.trim().replace(/^W\//, ''));
  if (!accepted.includes(etagOf(row))) throw Problem.preconditionFailed();
}
