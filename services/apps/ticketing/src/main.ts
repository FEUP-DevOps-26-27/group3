import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { TicketingModule } from './ticketing.module';
import {
  listenInternal,
  ProblemDetailsFilter,
  setupOpenApi,
} from '@app/common';

async function bootstrap() {
  const app = await NestFactory.create(TicketingModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app.useGlobalFilters(new ProblemDetailsFilter());
  setupOpenApi(app);
  const port = app.get(ConfigService).getOrThrow<number>('PORT');
  await app.listen(port);
  await listenInternal(app);
}
void bootstrap();
