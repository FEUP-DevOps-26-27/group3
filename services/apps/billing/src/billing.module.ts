import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from './config/env';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import {
  BrokerReadinessCheck,
  Exchanges,
  HealthModule,
  LoggingModule,
  MessagingModule,
  MetricsModule,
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
    MessagingModule.forRoot({
      exchange: Exchanges.BILLING,
      readsFrom: [Exchanges.TICKETING, Exchanges.PLACES],
    }),
    HealthModule.forRoot({ checks: [BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
