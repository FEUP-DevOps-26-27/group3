import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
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
import { envSchema } from './config/env';
import { DatabaseModule } from './database/database.module';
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
    DatabaseModule,
    MessagingModule.forRoot({
      exchange: Exchanges.TICKETING,
      readsFrom: [Exchanges.BILLING, Exchanges.EVENTS],
    }),
    OutboxModule,
    HealthModule.forRoot({ checks: [DatabaseCheck, BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [TicketingController],
  providers: [TicketingService],
})
export class TicketingModule {}
