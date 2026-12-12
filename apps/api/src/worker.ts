import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { nestLogLevels } from './app.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { DeliveryDispatcher } from './notifications/dispatcher.service.js';
import { NotificationEngine } from './notifications/engine.service.js';
import { SlaWatcher } from './notifications/sla-watcher.service.js';

/**
 * Worker de go-track: procesa el outbox (notificaciones), envía por los canales externos y
 * vigila los SLA. Se pueden correr varias réplicas: cada tarea toma filas con SKIP LOCKED.
 */
const config = loadConfig();
const app = await NestFactory.createApplicationContext(AppModule.register({ config }), {
  logger: nestLogLevels(config.LOG_LEVEL),
});
const logger = new Logger('Worker');
const engine = app.get(NotificationEngine);
const dispatcher = app.get(DeliveryDispatcher);
const watcher = app.get(SlaWatcher);

let stopping = false;
const timers = new Set<NodeJS.Timeout>();

/** Repite la tarea: si procesó un lote completo sigue de inmediato; si no, espera `ms`. */
function every(name: string, ms: number, task: () => Promise<number>, batch = Infinity) {
  const run = async () => {
    if (stopping) return;
    let again = false;
    try {
      again = (await task()) >= batch;
    } catch (error) {
      logger.error(`${name}: ${(error as Error).message}`);
    }
    if (stopping) return;
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        void run();
      },
      again ? 0 : ms,
    );
    timers.add(timer);
  };
  void run();
}

every('outbox', 2_000, () => engine.processOutbox(50), 50);
every('entregas', 2_000, () => dispatcher.dispatch(50), 50);
every('sla', 60_000, () => watcher.scan());
logger.log('Worker en marcha: outbox, entregas y SLA');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    stopping = true;
    timers.forEach(clearTimeout);
    logger.log('Deteniendo worker');
    void app.close().then(() => process.exit(0));
  });
}
