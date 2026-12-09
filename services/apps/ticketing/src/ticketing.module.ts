import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  BrokerReadinessCheck,
  Exchanges,
  HealthModule,
  LoggingModule,
  MessagingModule,
  MetricsModule,
  validateEnv,
} from '@app/common';
import { envSchema } from './config/env';
import { TicketingController } from './ticketing.controller';
import { TicketingService } from './ticketing.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: 'apps/ticketing/.env',
      validate: validateEnv(envSchema),
    }),
    LoggingModule,
    MessagingModule.forRoot({
      exchange: Exchanges.TICKETING,
      readsFrom: [Exchanges.BILLING, Exchanges.EVENTS],
    }),
    HealthModule.forRoot({ checks: [BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [TicketingController],
  providers: [TicketingService],
})
export class TicketingModule {}
