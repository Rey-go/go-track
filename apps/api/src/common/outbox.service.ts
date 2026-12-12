import { type Database, newId, outbox } from '@go-track/db';
import { Injectable } from '@nestjs/common';

type Executor = Pick<Database, 'insert'>;

/**
 * Publica eventos de dominio en la tabla outbox, dentro de la misma transacción que el cambio.
 * El worker los procesa después (notificaciones, webhooks).
 */
@Injectable()
export class OutboxService {
  async emit(tx: Executor, type: string, payload: Record<string, unknown>): Promise<void> {
    await tx.insert(outbox).values({ id: newId(), type, payload });
  }
}
