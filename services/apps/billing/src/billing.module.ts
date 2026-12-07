import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggingModule, validateEnv } from '@app/common';
import { envSchema } from './config/env';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: 'apps/billing/.env',
      validate: validateEnv(envSchema),
    }),
    LoggingModule,
  ],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
