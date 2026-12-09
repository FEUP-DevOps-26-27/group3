import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { HealthModule } from '../health/health.module';
import { setupOpenApi } from './setup-openapi';

async function appWithDocs(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        load: [() => ({ SERVICE_NAME: 'ticketing' })],
      }),
      HealthModule.forRoot(),
    ],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: false,
  });
  setupOpenApi(app);
  await app.init();
  return app;
}

describe('setupOpenApi in production', () => {
  const nodeEnv = process.env.NODE_ENV;

  afterAll(() => {
    process.env.NODE_ENV = nodeEnv;
  });

  it('serves neither Swagger UI nor the document', async () => {
    process.env.NODE_ENV = 'production';
    const app = await appWithDocs();
    await request(app.getHttpServer()).get('/docs').expect(404);
    await request(app.getHttpServer()).get('/openapi.json').expect(404);
    await app.close();
  });
});

describe('setupOpenApi', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await appWithDocs();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves the OpenAPI document with the app routes', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/openapi.json')
      .expect(200);
    expect(body.info.title).toBe('Ticketing API');
    expect(body.paths['/health/ready'].get.operationId).toBe('ready');
  });

  it('serves Swagger UI', async () => {
    const res = await request(app.getHttpServer()).get('/docs').expect(200);
    expect(res.text).toContain('swagger-ui');
  });
});
