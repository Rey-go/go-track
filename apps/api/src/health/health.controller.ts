import type { Schema } from '@go-track/contracts';
import type { DatabaseHandle } from '@go-track/db';
import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../auth/principal.js';
import { Operation } from '../common/contract.js';
import { Problem } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DATABASE_HANDLE } from '../database/database.module.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE_HANDLE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @Public()
  @Operation('getHealth')
  async health(): Promise<Schema<'Health'>> {
    try {
      await this.database.pool.query('select 1');
    } catch {
      // Sin base de datos el servicio no puede operar: 503 para que el balanceador lo saque.
      throw new Problem(
        503,
        'service_unavailable',
        'Servicio no disponible',
        'La base de datos no responde',
      );
    }
    return { status: 'ok', version: this.config.APP_VERSION, checks: { database: 'ok' } };
  }
}
