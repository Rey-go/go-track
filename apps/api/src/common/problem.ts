import { HttpException } from '@nestjs/common';

const PROBLEM_BASE = 'https://go-track.dev/problems/';

export interface FieldError {
  path: string;
  message: string;
}

export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code?: string;
  errors?: FieldError[];
}

/** Error de la API en formato RFC 9457. `code` es estable y sirve para la lógica del cliente. */
export class Problem extends HttpException {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    readonly title: string,
    readonly detail?: string,
    readonly errors?: FieldError[],
  ) {
    super(title, httpStatus);
  }

  toBody(instance?: string): ProblemBody {
    return {
      type: PROBLEM_BASE + this.code.replace(/_/g, '-'),
      title: this.title,
      status: this.httpStatus,
      ...(this.detail ? { detail: this.detail } : {}),
      ...(instance ? { instance } : {}),
      code: this.code,
      ...(this.errors?.length ? { errors: this.errors } : {}),
    };
  }

  static badRequest(detail: string, errors?: FieldError[]) {
    return new Problem(400, 'validation_failed', 'La solicitud no es válida', detail, errors);
  }

  static unauthorized(detail = 'Falta el token de acceso o no es válido', code = 'unauthorized') {
    return new Problem(401, code, 'No autenticado', detail);
  }

  static forbidden(code: string, detail: string) {
    return new Problem(403, code, 'Acceso denegado', detail);
  }

  static notFound(detail = 'El recurso no existe') {
    return new Problem(404, 'not_found', 'No encontrado', detail);
  }

  static conflict(code: string, detail: string) {
    return new Problem(409, code, 'Conflicto', detail);
  }

  static preconditionFailed() {
    return new Problem(
      412,
      'precondition_failed',
      'El recurso cambió',
      'El recurso fue modificado por otra persona. Vuelve a cargarlo e intenta de nuevo.',
    );
  }
}
