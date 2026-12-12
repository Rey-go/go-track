import { type Database, idempotencyKeys } from '@go-track/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { DB } from '../database/database.module.js';
import { Problem } from './problem.js';

type Executor = Pick<Database, 'insert'>;

/** Respuestas guardadas por Idempotency-Key: un reintento devuelve lo mismo sin repetir la acción. */
@Injectable()
export class IdempotencyService {
  constructor(@Inject(DB) private readonly db: Database) {}

  static hash(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  /** Devuelve la respuesta guardada, o undefined si la clave es nueva. */
  async lookup<T>(userId: string, key: string | undefined, requestHash: string) {
    if (!key) return undefined;
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
    if (!row) return undefined;
    if (row.requestHash !== requestHash) {
      throw Problem.conflict(
        'idempotency_key_reused',
        'La clave Idempotency-Key ya se usó con otros datos',
      );
    }
    return { status: row.responseStatus, body: row.responseBody as T };
  }

  async store(
    tx: Executor,
    userId: string,
    key: string | undefined,
    requestHash: string,
    status: number,
    body: unknown,
  ) {
    if (!key) return;
    await tx
      .insert(idempotencyKeys)
      .values({ userId, key, requestHash, responseStatus: status, responseBody: body as object });
  }
}
