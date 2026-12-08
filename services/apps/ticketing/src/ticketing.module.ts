import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthModule, LoggingModule, validateEnv } from '@app/common';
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
    HealthModule.forRoot(),
  ],
  controllers: [TicketingController],
  providers: [TicketingService],
})
export class TicketingModule {}
