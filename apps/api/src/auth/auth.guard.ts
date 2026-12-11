import { can, type Permission } from '@go-track/auth';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { Problem } from '../common/problem.js';
import { UsersService } from '../users/users.service.js';
import { IS_PUBLIC_KEY, PERMISSION_KEY } from './principal.js';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.js';

/**
 * Guard global. Todo endpoint exige autenticación salvo los marcados con @Public().
 *  1. Verifica el token de Microsoft Entra ID (primera llave: cuenta del dominio de Go).
 *  2. Comprueba que la persona esté habilitada en go-track (segunda llave).
 *  3. Si el endpoint declara @RequirePermission, comprueba que algún rol lo conceda.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = bearerToken(request.headers.authorization);
    if (!token) throw Problem.unauthorized();

    const identity = await this.verifier.verify(token);
    const principal = await this.users.resolveLogin(identity, request.ip);
    request.principal = principal;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION_KEY,
      targets,
    );
    if (permission && !can(principal.roles, permission)) {
      throw Problem.forbidden('missing_permission', `Necesitas el permiso ${permission}`);
    }
    return true;
  }
}

function bearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return match?.[1];
}
