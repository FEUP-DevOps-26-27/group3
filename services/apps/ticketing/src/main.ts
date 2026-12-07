import { NestFactory } from '@nestjs/core';
import { TicketingModule } from './ticketing.module';

async function bootstrap() {
  const app = await NestFactory.create(TicketingModule);
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
