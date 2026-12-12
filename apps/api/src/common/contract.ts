import { loadOpenApi } from '@go-track/contracts';
import { SetMetadata } from '@nestjs/common';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { Problem, type FieldError } from './problem.js';

// ajv-formats se publica como CommonJS.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;

const SPEC_ID = 'openapi';
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

type JsonObject = Record<string, unknown>;

interface ParameterObject {
  name: string;
  in: 'query' | 'path' | 'header' | 'cookie';
  required?: boolean;
  schema?: JsonObject;
}

export interface OperationInfo {
  operationId: string;
  method: string;
  path: string;
  isPublic: boolean;
}

interface CompiledOperation extends OperationInfo {
  path: string;
  /** Parámetros de query tipo arreglo que llegan separados por coma. */
  csvQuery: string[];
  query?: ValidateFunction;
  params?: ValidateFunction;
  headers?: ValidateFunction;
  body?: ValidateFunction;
  bodyRequired: boolean;
}

export const OPERATION_KEY = 'go-track:operation';

/**
 * Vincula un handler con una operación del contrato OpenAPI.
 * La solicitud se valida contra el contrato antes de llegar al handler.
 */
export const Operation = (operationId: string) => SetMetadata(OPERATION_KEY, operationId);

/**
 * Valida solicitudes (y en pruebas, respuestas) contra packages/contracts/openapi.yaml.
 * El contrato es la fuente de verdad: si cambia, la validación cambia con él.
 */
export class ContractValidator {
  private readonly spec: JsonObject;
  private readonly strictAjv: Ajv2020;
  private readonly coercingAjv: Ajv2020;
  private readonly operations = new Map<string, CompiledOperation>();

  constructor(spec: JsonObject = loadOpenApi()) {
    this.spec = spec;
    this.strictAjv = this.createAjv(false);
    this.coercingAjv = this.createAjv(true);
    this.compileOperations();
  }

  listOperations(): OperationInfo[] {
    return [...this.operations.values()].map(({ operationId, method, path, isPublic }) => ({
      operationId,
      method,
      path,
      isPublic,
    }));
  }

  has(operationId: string): boolean {
    return this.operations.has(operationId);
  }

  /** Valida y normaliza (tipos y valores por defecto) la solicitud. Lanza 400 si no cumple. */
  validateRequest(
    operationId: string,
    request: { params?: unknown; query?: unknown; headers?: unknown; body?: unknown },
  ): void {
    const op = this.operations.get(operationId);
    if (!op) throw new Error(`Operación desconocida en el contrato: ${operationId}`);

    const errors: FieldError[] = [];
    const run = (validate: ValidateFunction | undefined, data: unknown, prefix: string) => {
      if (validate && !validate(data ?? {})) errors.push(...toFieldErrors(validate.errors, prefix));
    };

    if (request.query && typeof request.query === 'object') {
      const query = request.query as Record<string, unknown>;
      for (const name of op.csvQuery) {
        if (typeof query[name] === 'string') query[name] = (query[name] as string).split(',');
      }
    }

    run(op.params, request.params, 'path');
    run(op.query, request.query, 'query');
    run(op.headers, request.headers, 'header');

    if (op.body) {
      if (request.body === undefined || request.body === null) {
        if (op.bodyRequired) errors.push({ path: 'body', message: 'El cuerpo es obligatorio' });
      } else if (!op.body(request.body)) {
        errors.push(...toFieldErrors(op.body.errors, 'body'));
      }
    }

    if (errors.length)
      throw Problem.badRequest('La solicitud no cumple el contrato de la API', errors);
  }

  /** Valida una respuesta contra el contrato. Devuelve los errores (vacío si es válida). */
  validateResponse(operationId: string, status: number, body: unknown): string[] {
    const op = this.operations.get(operationId);
    if (!op) return [`Operación desconocida: ${operationId}`];
    const responses = this.resolve(this.operationObject(op).responses) as JsonObject;
    const response = this.resolve(responses[String(status)] ?? responses.default);
    if (!response) return [`El contrato no declara la respuesta ${status} para ${operationId}`];
    const content = (response as JsonObject).content as JsonObject | undefined;
    if (!content) return body === undefined || body === '' ? [] : ['El contrato no declara cuerpo'];
    const media = (content['application/json'] ?? content['application/problem+json']) as
      JsonObject | undefined;
    if (!media?.schema) return [];
    const validate = this.strictAjv.compile(this.rebase(media.schema as JsonObject));
    return validate(body)
      ? []
      : toFieldErrors(validate.errors, 'body').map((e) => `${e.path}: ${e.message}`);
  }

  private createAjv(coerce: boolean): Ajv2020 {
    const ajv = new Ajv2020({
      strict: false,
      allErrors: true,
      useDefaults: true,
      coerceTypes: coerce ? 'array' : false,
    });
    addFormats(ajv);
    ajv.addSchema(this.spec, SPEC_ID);
    return ajv;
  }

  private compileOperations(): void {
    const paths = (this.spec.paths ?? {}) as Record<string, JsonObject>;
    const globalSecurity = (this.spec.security ?? []) as unknown[];

    for (const [path, pathItem] of Object.entries(paths)) {
      const shared = ((pathItem.parameters ?? []) as JsonObject[]).map(
        (p) => this.resolve(p) as ParameterObject,
      );
      for (const method of HTTP_METHODS) {
        const operation = pathItem[method] as JsonObject | undefined;
        if (!operation) continue;
        const operationId = operation.operationId as string;
        const own = ((operation.parameters ?? []) as JsonObject[]).map(
          (p) => this.resolve(p) as ParameterObject,
        );
        const parameters = mergeParameters(shared, own);
        const security = (operation.security ?? globalSecurity) as unknown[];
        const requestBody = this.resolve(operation.requestBody) as JsonObject | undefined;
        const bodySchema = (
          (requestBody?.content as JsonObject | undefined)?.['application/json'] as
            JsonObject | undefined
        )?.schema as JsonObject | undefined;

        this.operations.set(operationId, {
          operationId,
          method: method.toUpperCase(),
          path,
          csvQuery: parameters
            .filter((p) => p.in === 'query' && p.schema?.type === 'array')
            .map((p) => p.name),
          isPublic: security.length === 0,
          params: this.compileParameters(parameters, 'path', true),
          query: this.compileParameters(parameters, 'query', true),
          headers: this.compileParameters(parameters, 'header', false),
          body: bodySchema ? this.strictAjv.compile(this.rebase(bodySchema)) : undefined,
          bodyRequired: Boolean(requestBody?.required),
        });
      }
    }
  }

  private compileParameters(
    parameters: ParameterObject[],
    location: 'path' | 'query' | 'header',
    coerce: boolean,
  ): ValidateFunction | undefined {
    const selected = parameters.filter((p) => p.in === location);
    if (!selected.length) return undefined;
    // Los headers llegan en minúsculas.
    const key = (name: string) => (location === 'header' ? name.toLowerCase() : name);
    const schema = {
      type: 'object',
      properties: Object.fromEntries(
        selected.map((p) => [key(p.name), this.rebase(p.schema ?? {})]),
      ),
      required: selected.filter((p) => p.required).map((p) => key(p.name)),
    };
    return (coerce ? this.coercingAjv : this.strictAjv).compile(schema);
  }

  private operationObject(op: CompiledOperation): JsonObject {
    const paths = this.spec.paths as Record<string, JsonObject>;
    return paths[op.path]?.[op.method.toLowerCase()] as JsonObject;
  }

  /** Resuelve un `$ref` local (#/components/...). */
  private resolve(value: unknown): unknown {
    if (!value || typeof value !== 'object' || !('$ref' in value)) return value;
    const ref = (value as { $ref: string }).$ref;
    const target = ref
      .replace(/^#\//, '')
      .split('/')
      .reduce<unknown>(
        (node, part) => (node as JsonObject | undefined)?.[decodePointer(part)],
        this.spec,
      );
    return this.resolve(target);
  }

  /** Reescribe los `$ref` locales para que apunten al contrato registrado en Ajv. */
  private rebase(schema: JsonObject): JsonObject {
    return JSON.parse(
      JSON.stringify(schema).replace(/"\$ref":"#\//g, `"$ref":"${SPEC_ID}#/`),
    ) as JsonObject;
  }
}

function mergeParameters(shared: ParameterObject[], own: ParameterObject[]): ParameterObject[] {
  const byKey = new Map<string, ParameterObject>();
  for (const p of [...shared, ...own]) byKey.set(`${p.in}:${p.name}`, p);
  return [...byKey.values()];
}

function decodePointer(part: string): string {
  return part.replace(/~1/g, '/').replace(/~0/g, '~');
}

function toFieldErrors(errors: ErrorObject[] | null | undefined, prefix: string): FieldError[] {
  return (errors ?? []).map((error) => {
    const extra =
      error.keyword === 'required'
        ? `/${(error.params as { missingProperty: string }).missingProperty}`
        : error.keyword === 'additionalProperties'
          ? `/${(error.params as { additionalProperty: string }).additionalProperty}`
          : '';
    const pointer = `${error.instancePath}${extra}`;
    return {
      path: prefix + pointer.replace(/\//g, '.'),
      message: describe(error),
    };
  });
}

function describe(error: ErrorObject): string {
  switch (error.keyword) {
    case 'required':
      return 'Campo obligatorio';
    case 'additionalProperties':
      return 'Campo no permitido';
    case 'enum':
      return `Debe ser uno de: ${((error.params as { allowedValues: unknown[] }).allowedValues ?? []).join(', ')}`;
    case 'format':
      return `Formato inválido (${(error.params as { format: string }).format})`;
    case 'type':
      return `Debe ser de tipo ${(error.params as { type: string }).type}`;
    default:
      return error.message ?? 'Valor inválido';
  }
}
