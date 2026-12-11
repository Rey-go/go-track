import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import type { Observable } from 'rxjs';
import { ContractValidator, OPERATION_KEY } from './contract.js';

/** Valida cada solicitud contra su operación del contrato OpenAPI. */
@Injectable()
export class ContractInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ContractValidator) private readonly contract: ContractValidator,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const operationId = this.reflector.get<string | undefined>(OPERATION_KEY, context.getHandler());
    if (operationId) {
      const request = context.switchToHttp().getRequest<FastifyRequest>();
      this.contract.validateRequest(operationId, request);
    }
    return next.handle();
  }
}
