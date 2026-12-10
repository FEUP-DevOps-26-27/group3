import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from './config/env';
import { DatabaseModule } from './database/database.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import {
  BrokerReadinessCheck,
  DatabaseCheck,
  Exchanges,
  HealthModule,
  LoggingModule,
  MessagingModule,
  MetricsModule,
  OutboxModule,
  validateEnv,
} from '@app/common';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: 'apps/billing/.env',
      validate: validateEnv(envSchema),
    }),
    LoggingModule,
    DatabaseModule,
    MessagingModule.forRoot({
      exchange: Exchanges.BILLING,
      readsFrom: [Exchanges.TICKETING, Exchanges.PLACES],
    }),
    OutboxModule,
    HealthModule.forRoot({ checks: [DatabaseCheck, BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
