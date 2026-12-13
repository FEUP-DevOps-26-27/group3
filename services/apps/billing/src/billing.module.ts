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
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import {
  FakePaymentProvider,
  PaymentProvider,
} from './provider/payment-provider';
import { ReservationCopyService } from './reservations/reservation-copy.service';
import { VenueChargeExpiryJob } from './venue-charges/venue-charge-expiry.job';
import { VenueChargesController } from './venue-charges/venue-charges.controller';
import { VenueChargesService } from './venue-charges/venue-charges.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['apps/billing/.env', 'apps/billing/.env.example'],
      validate: validateEnv(envSchema),
    }),
    LoggingModule,
    AuthModule,
    DatabaseModule,
    MessagingModule.forRoot({
      exchange: Exchanges.BILLING,
      queuePrefix: QueuePrefixes.BILLING,
      readsFrom: [Exchanges.TICKETING, Exchanges.PLACES],
    }),
    OutboxModule,
    HealthModule.forRoot({ checks: [DatabaseCheck, BrokerReadinessCheck] }),
    MetricsModule,
  ],
  controllers: [PaymentsController, InvoicesController, VenueChargesController],
  providers: [
    { provide: PaymentProvider, useClass: FakePaymentProvider },
    ReservationCopyService,
    PaymentsService,
    InvoicesService,
    VenueChargesService,
    VenueChargeExpiryJob,
  ],
})
export class BillingModule {}
