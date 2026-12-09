import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { HealthModule } from '../health/health.module';
import { BrokerReadinessCheck, MessagingModule } from './messaging.module';

describe('MessagingModule', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              SERVICE_NAME: 'test',
              // Nothing listens here, so the broker stays unreachable.
              RABBITMQ_URL: 'amqp://guest:guest@127.0.0.1:1',
            }),
          ],
        }),
        MessagingModule.forRoot({ exchange: 'test.events', queue: 'test' }),
        HealthModule.forRoot({ checks: [BrokerReadinessCheck] }),
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('is not ready while the broker is unreachable', async () => {
    await request(app.getHttpServer())
      .get('/health/ready')
      .expect(503, { status: 'DOWN', checks: { broker: 'DOWN' } });
  });
});
