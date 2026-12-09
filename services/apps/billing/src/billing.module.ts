import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from './config/env';
import { DatabaseModule } from './database/database.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import {
  DatabaseCheck,
  HealthModule,
  LoggingModule,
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
    DatabaseModule,
    HealthModule.forRoot({ checks: [DatabaseCheck] }),
    MetricsModule,
  ],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
