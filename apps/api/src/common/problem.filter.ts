import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Problem, type ProblemBody } from './problem.js';

const TITLES: Record<number, [string, string]> = {
  400: ['validation_failed', 'La solicitud no es válida'],
  401: ['unauthorized', 'No autenticado'],
  403: ['forbidden', 'Acceso denegado'],
  404: ['not_found', 'No encontrado'],
  405: ['method_not_allowed', 'Método no permitido'],
  409: ['conflict', 'Conflicto'],
  413: ['payload_too_large', 'La solicitud es demasiado grande'],
  415: ['unsupported_media_type', 'Tipo de contenido no soportado'],
  429: ['too_many_requests', 'Demasiadas solicitudes'],
};

/** Convierte cualquier error en una respuesta `application/problem+json`. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();
    const instance = request.url.split('?')[0];

    let body: ProblemBody;
    if (exception instanceof Problem) {
      body = exception.toBody(instance);
    } else if (exception instanceof HttpException || isFastifyError(exception)) {
      const status =
        exception instanceof HttpException ? exception.getStatus() : exception.statusCode;
      const [code, title] = TITLES[status] ?? ['error', 'Error'];
      body = new Problem(status, code, title).toBody(instance);
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      body = new Problem(
        500,
        'internal_error',
        'Error interno',
        'Ocurrió un error inesperado',
      ).toBody(instance);
    }

    void reply.status(body.status).header('content-type', 'application/problem+json').send(body);
  }
}

function isFastifyError(error: unknown): error is { statusCode: number } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof (error as { statusCode: unknown }).statusCode === 'number' &&
    (error as { statusCode: number }).statusCode < 500
  );
}
