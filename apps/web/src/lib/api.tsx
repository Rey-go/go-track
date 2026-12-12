'use client';

import {
  createGoTrackClient,
  GoTrackError,
  unwrap,
  type GoTrackClient,
  type Schema,
} from '@go-track/sdk';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState } from 'react';
import { useAuth } from './auth';

export { GoTrackError, unwrap };
export type { Schema };

const ApiContext = createContext<GoTrackClient | null>(null);

export function ApiProvider({ children }: { children: React.ReactNode }) {
  const { getToken } = useAuth();
  const client = useMemo(
    () => createGoTrackClient({ baseUrl: `${window.location.origin}/api/v1`, token: getToken }),
    [getToken],
  );
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: true,
            retry: (count, error) =>
              !(error instanceof GoTrackError && error.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <ApiContext.Provider value={client}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiContext.Provider>
  );
}

export function useApi(): GoTrackClient {
  const client = useContext(ApiContext);
  if (!client) throw new Error('useApi fuera de ApiProvider');
  return client;
}

/** Mensaje legible de un error de la API. */
export function errorMessage(error: unknown): string {
  if (error instanceof GoTrackError) {
    if (error.status === 403) return 'No tienes permiso para esta acción.';
    if (error.status === 404) return 'No se encontró o no tienes acceso.';
    const fields = error.problem?.errors?.map((e) => e.message).join(' · ');
    return fields ? `${error.message}: ${fields}` : error.message;
  }
  return error instanceof Error ? error.message : 'Error inesperado';
}

export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: ['me'], queryFn: () => unwrap(api.GET('/me')), staleTime: 300_000 });
}

export function usePermissions() {
  const api = useApi();
  const query = useQuery({
    queryKey: ['me', 'permissions'],
    queryFn: () => unwrap(api.GET('/me/permissions')),
    staleTime: 300_000,
  });
  const can = (permission: string, minScope?: Schema<'Scope'>) => {
    const grant = query.data?.permissions.find((p) => p.permission === permission);
    if (!grant) return false;
    if (!minScope) return true;
    const order = ['own', 'project', 'client', 'global'];
    return order.indexOf(grant.scope) >= order.indexOf(minScope);
  };
  // Equipo de Go (no cliente externo): la API usa el mismo criterio para lo interno.
  const staff = can('tickets:read-internal');
  return { ...query, can, staff };
}

/** Diccionario id → nombre de las personas visibles (para mostrar responsables y autores). */
export function usePeople() {
  const api = useApi();
  const { can } = usePermissions();
  const allowed = can('users:read');
  const query = useQuery({
    queryKey: ['users', 'directory'],
    enabled: allowed,
    staleTime: 300_000,
    queryFn: async () => {
      const people: Schema<'User'>[] = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.GET('/users', { params: { query: { limit: 100, cursor, status: 'active' } } }),
        );
        people.push(...page.data);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && people.length < 2000);
      return people;
    },
  });
  const byId = useMemo(
    () => new Map((query.data ?? []).map((u) => [u.id, u] as const)),
    [query.data],
  );
  return {
    people: query.data ?? [],
    byId,
    name: (id?: string | null) => (id ? byId.get(id)?.displayName : undefined),
  };
}

/** Idempotency-Key para las creaciones que lo aceptan. */
export function idempotencyKey(): string {
  return crypto.randomUUID();
}

/** Proyectos visibles para la persona (para filtros, selectores y nombres). */
export function useProjects() {
  const api = useApi();
  const { can } = usePermissions();
  const query = useQuery({
    queryKey: ['projects', 'all'],
    enabled: can('projects:read'),
    staleTime: 120_000,
    queryFn: async () => {
      const projects: Schema<'Project'>[] = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.GET('/projects', { params: { query: { limit: 100, cursor } } }),
        );
        projects.push(...page.data);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && projects.length < 1000);
      return projects;
    },
  });
  const byId = useMemo(
    () => new Map((query.data ?? []).map((p) => [p.id, p] as const)),
    [query.data],
  );
  return { ...query, projects: query.data ?? [], byId };
}

/** Clientes visibles (para selectores y nombres). */
export function useClients() {
  const api = useApi();
  const { can } = usePermissions();
  const query = useQuery({
    queryKey: ['clients', 'all'],
    enabled: can('clients:read'),
    staleTime: 120_000,
    queryFn: async () => {
      const clients: Schema<'Client'>[] = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.GET('/clients', { params: { query: { limit: 100, cursor } } }),
        );
        clients.push(...page.data);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && clients.length < 1000);
      return clients;
    },
  });
  const byId = useMemo(
    () => new Map((query.data ?? []).map((c) => [c.id, c] as const)),
    [query.data],
  );
  return { ...query, clients: query.data ?? [], byId };
}
