import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditController } from './audit/audit.controller.js';
import { AuditService } from './audit/audit.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { ClientsController, ContractsController } from './clients/clients.controller.js';
import { ClientsService } from './clients/clients.service.js';
import { ContractsService } from './clients/contracts.service.js';
import {
  InvoicesController,
  MilestonesController,
  ProjectFinanceController,
  ReportsController,
  UserCostsController,
} from './finance/finance.controller.js';
import { FinanceService } from './finance/finance.service.js';
import { ReportsService } from './finance/reports.service.js';
import { CHANNEL_ADAPTERS, type ChannelAdapter } from './notifications/channels/channel.js';
import { defaultChannels } from './notifications/channels/index.js';
import { DeliveryDispatcher } from './notifications/dispatcher.service.js';
import { NotificationEngine } from './notifications/engine.service.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { SlaWatcher } from './notifications/sla-watcher.service.js';
import { WhatsAppController } from './whatsapp/whatsapp.controller.js';
import { CloudWhatsAppApi, WHATSAPP_API, type WhatsAppApi } from './whatsapp/whatsapp.client.js';
import { WhatsAppService } from './whatsapp/whatsapp.service.js';
import { IdempotencyService } from './common/idempotency.service.js';
import { OutboxService } from './common/outbox.service.js';
import { ProjectsController } from './projects/projects.controller.js';
import { ProjectsService } from './projects/projects.service.js';
import { TicketsController } from './tickets/tickets.controller.js';
import { TicketsService } from './tickets/tickets.service.js';
import { TimeController } from './time/time.controller.js';
import { TimeService } from './time/time.service.js';
import { WorkController } from './work/work.controller.js';
import { WorkService } from './work/work.service.js';
import { EntraTokenVerifier, TOKEN_VERIFIER, type TokenVerifier } from './auth/token-verifier.js';
import { ContractValidator } from './common/contract.js';
import { ContractInterceptor } from './common/contract.interceptor.js';
import { ProblemFilter } from './common/problem.filter.js';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { DB, DatabaseModule } from './database/database.module.js';
import type { Database } from '@go-track/db';
import { HealthController } from './health/health.controller.js';
import { RolesController } from './roles/roles.controller.js';
import { MeController } from './users/me.controller.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

export interface AppModuleOptions {
  config: AppConfig;
  /** Permite reemplazar la verificación de tokens (pruebas). */
  tokenVerifier?: TokenVerifier;
  /** Permite reemplazar los canales de notificación (pruebas). */
  channels?: ChannelAdapter[];
  /** Permite reemplazar el cliente de WhatsApp (pruebas). */
  whatsapp?: WhatsAppApi;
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
        ClientsController,
        ContractsController,
        ProjectsController,
        TicketsController,
        WorkController,
        TimeController,
        ProjectFinanceController,
        UserCostsController,
        MilestonesController,
        InvoicesController,
        ReportsController,
        NotificationsController,
        WhatsAppController,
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
        OutboxService,
        IdempotencyService,
        ClientsService,
        ContractsService,
        ProjectsService,
        TicketsService,
        WorkService,
        TimeService,
        FinanceService,
        ReportsService,
        NotificationsService,
        NotificationEngine,
        DeliveryDispatcher,
        SlaWatcher,
        WhatsAppService,
        {
          provide: WHATSAPP_API,
          useValue: options.whatsapp ?? new CloudWhatsAppApi(options.config),
        },
        {
          provide: CHANNEL_ADAPTERS,
          useFactory: (db: Database, whatsapp: WhatsAppApi) =>
            options.channels ?? defaultChannels(options.config, db, whatsapp),
          inject: [DB, WHATSAPP_API],
        },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_INTERCEPTOR, useClass: ContractInterceptor },
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
      exports: [APP_CONFIG],
    };
  }
}
