import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditController } from './audit/audit.controller.js';
import { AuditService } from './audit/audit.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { EntraTokenVerifier, TOKEN_VERIFIER, type TokenVerifier } from './auth/token-verifier.js';
import { ContractValidator } from './common/contract.js';
import { ContractInterceptor } from './common/contract.interceptor.js';
import { ProblemFilter } from './common/problem.filter.js';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { RolesController } from './roles/roles.controller.js';
import { MeController } from './users/me.controller.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

export interface AppModuleOptions {
  config: AppConfig;
  /** Permite reemplazar la verificación de tokens (pruebas). */
  tokenVerifier?: TokenVerifier;
}

@Module({})
export class AppModule {
  static register(options: AppModuleOptions): DynamicModule {
    const configProvider: Provider = { provide: APP_CONFIG, useValue: options.config };
    return {
      module: AppModule,
      global: true,
      imports: [DatabaseModule],
      controllers: [
        HealthController,
        MeController,
        UsersController,
        RolesController,
        AuditController,
      ],
      providers: [
        configProvider,
        { provide: ContractValidator, useValue: new ContractValidator() },
        {
          provide: TOKEN_VERIFIER,
          useValue: options.tokenVerifier ?? new EntraTokenVerifier(options.config),
        },
        AuditService,
        UsersService,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_INTERCEPTOR, useClass: ContractInterceptor },
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
      exports: [APP_CONFIG],
    };
  }
}
