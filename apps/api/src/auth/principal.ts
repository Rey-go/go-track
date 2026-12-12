import type { RoleKey } from '@go-track/auth';
import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@go-track/auth';
import type { FastifyRequest } from 'fastify';

/** Usuario autenticado y habilitado en go-track. */
export interface Principal {
  id: string;
  email: string;
  displayName: string;
  roles: RoleKey[];
  /** Clientes asignados como Delivery Manager (alcance `client`). */
  clientIds: string[];
  /** Proyectos donde es miembro (alcance `project`). */
  projectIds: string[];
  /** Clientes de esos proyectos (para ver el cliente con alcance `project`). */
  projectClientIds: string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

export const IS_PUBLIC_KEY = 'go-track:public';
export const PERMISSION_KEY = 'go-track:permission';

/** Endpoint sin autenticación (por ejemplo, /health). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Permiso que se exige para entrar al endpoint. El alcance se verifica en el servicio. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal => {
  const principal = ctx.switchToHttp().getRequest<FastifyRequest>().principal;
  if (!principal) throw new Error('CurrentUser usado en un endpoint público');
  return principal;
});

export const ClientIp = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest<FastifyRequest>().ip,
);
