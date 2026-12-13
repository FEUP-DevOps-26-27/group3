import { Injectable, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { HealthModule, type HealthModuleOptions } from './health.module';
import type { ReadinessCheck } from './readiness-check';

@Injectable()
class UpCheck implements ReadinessCheck {
  readonly name = 'database';
  isReady() {
    return Promise.resolve(true);
  }
}

@Injectable()
class DownCheck implements ReadinessCheck {
  readonly name = 'broker';
  isReady() {
    return Promise.resolve(false);
  }
}

@Injectable()
class OptionalDownCheck extends DownCheck {
  readonly critical = false;
}

async function appWith(
  checks: HealthModuleOptions['checks'],
): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({
    imports: [HealthModule.forRoot({ checks })],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: false,
  });
  await app.init();
  return app;
}

describe('HealthController', () => {
  let app: INestApplication<App>;

  afterEach(async () => {
    await app.close();
  });

  it('is live without checking dependencies', async () => {
    app = await appWith([DownCheck]);
    await request(app.getHttpServer())
      .get('/health/live')
      .expect(200, { status: 'UP' });
  });

  it('is ready when every check passes', async () => {
    app = await appWith([UpCheck]);
    await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200, { status: 'UP', checks: { database: 'UP' } });
  });

  it('answers 503 and names the failing dependency', async () => {
    app = await appWith([UpCheck, DownCheck]);
    await request(app.getHttpServer())
      .get('/health/ready')
      .expect(503, {
        status: 'DOWN',
        checks: { database: 'UP', broker: 'DOWN' },
      });
  });

  it('reports a non-critical dependency without becoming unready', async () => {
    app = await appWith([UpCheck, OptionalDownCheck]);
    await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200, {
        status: 'UP',
        checks: { database: 'UP', broker: 'DOWN' },
      });
  });
});
