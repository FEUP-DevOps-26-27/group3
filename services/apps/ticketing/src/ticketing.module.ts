import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  AuthModule,
  BrokerReadinessCheck,
  DatabaseCheck,
  Exchanges,
  HealthModule,
  LoggingModule,
  MessagingModule,
  MetricsModule,
  OutboxModule,
  QueuePrefixes,
  validateEnv,
} from '@app/common';
import { envSchema } from './config/env';
import { DatabaseModule } from './database/database.module';
import { CatalogueService } from './events/catalogue.service';
import { EventCopyService } from './events/event-copy.service';
import { EventsController } from './events/events.controller';
import { UpstreamClient } from './events/upstream.client';
import { ReservationExpiryJob } from './reservations/reservation-expiry.job';
import { ReservationsController } from './reservations/reservations.controller';
import { ReservationsService } from './reservations/reservations.service';
import { TicketsController } from './tickets/tickets.controller';
import { TicketsService } from './tickets/tickets.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['apps/ticketing/.env', 'apps/ticketing/.env.example'],
      validate: validateEnv(envSchema),
    }),
    LoggingModule,
    AuthModule,
    DatabaseModule,
    MessagingModule.forRoot({
      exchange: Exchanges.TICKETING,
      queuePrefix: QueuePrefixes.TICKETING,
      readsFrom: [Exchanges.BILLING, Exchanges.EVENTS],
    }),
    OutboxModule,
    HealthModule.forRoot({ checks: [DatabaseCheck, BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [EventsController, ReservationsController, TicketsController],
  providers: [
    UpstreamClient,
    EventCopyService,
    CatalogueService,
    ReservationsService,
    ReservationExpiryJob,
    TicketsService,
  ],
})
export class TicketingModule {}
