import type { components, paths } from '@go-track/contracts';
import createClient, { type Client, type Middleware } from 'openapi-fetch';

export type { components, paths };
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name];
export type Problem = components['schemas']['Problem'];

export interface GoTrackClientOptions {
  /** URL base de la API, por ejemplo https://track.go-scm.com/api/v1 */
  baseUrl: string;
  /** Token de acceso de Entra ID, o una función que lo entrega (y lo renueva). */
  token: string | (() => string | Promise<string>);
  fetch?: typeof fetch;
  /** Encabezados adicionales en cada llamada. */
  headers?: Record<string, string>;
}

export type GoTrackClient = Client<paths>;

/** Error de la API con el detalle RFC 9457. */
export class GoTrackError extends Error {
  constructor(
    readonly status: number,
    readonly problem: Partial<Problem> | undefined,
  ) {
    super(problem?.detail ?? problem?.title ?? `Error ${status}`);
    this.name = 'GoTrackError';
  }

  get code(): string | undefined {
    return this.problem?.code;
  }
}

/**
 * Cliente tipado de la API de go-track, generado desde el contrato OpenAPI.
 *
 * ```ts
 * const api = createGoTrackClient({ baseUrl, token });
 * const tickets = await unwrap(api.GET('/tickets', { params: { query: { limit: 20 } } }));
 * ```
 */
export function createGoTrackClient(options: GoTrackClientOptions): GoTrackClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/$/, ''),
    fetch: options.fetch,
    headers: options.headers,
    querySerializer: { array: { style: 'form', explode: false } },
  });
  const auth: Middleware = {
    async onRequest({ request }) {
      const token = typeof options.token === 'function' ? await options.token() : options.token;
      request.headers.set('authorization', `Bearer ${token}`);
      return request;
    },
  };
  client.use(auth);
  return client;
}

/** Devuelve los datos de una respuesta exitosa o lanza `GoTrackError`. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) throw new GoTrackError(response.status, error as Partial<Problem>);
  return data as T;
}
