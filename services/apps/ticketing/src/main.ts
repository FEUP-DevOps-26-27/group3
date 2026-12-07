import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { TicketingModule } from './ticketing.module';

async function bootstrap() {
  const app = await NestFactory.create(TicketingModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const port = app.get(ConfigService).getOrThrow<number>('PORT');
  await app.listen(port);
}
void bootstrap();
