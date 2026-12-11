import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export type { components, operations, paths } from './generated/schema.js';

import type { components } from './generated/schema.js';

/** Atajo para los esquemas del contrato: `Schema<'User'>`. */
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name];

/** Ruta absoluta al archivo openapi.yaml. */
export const OPENAPI_PATH = fileURLToPath(new URL('../openapi.yaml', import.meta.url));

let cached: Record<string, unknown> | undefined;

/** El contrato OpenAPI como objeto. */
export function loadOpenApi(): Record<string, unknown> {
  cached ??= parse(readFileSync(OPENAPI_PATH, 'utf8')) as Record<string, unknown>;
  return cached;
}
