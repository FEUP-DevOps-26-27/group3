import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { ProblemDetailsFilter } from '@app/common';
import { TicketingModule } from './../src/ticketing.module';

describe('TicketingModule (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [TicketingModule],
    }).compile();

    app = moduleFixture.createNestApplication({ logger: false });
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('is alive', () => {
    return request(app.getHttpServer()).get('/health/live').expect(200);
  });

  it('refuses a request without a signed-in user with 401', () => {
    return request(app.getHttpServer())
      .get('/ticketing/events/e-1/sales')
      .expect(401)
      .expect('content-type', /application\/problem\+json/);
  });

  it('refuses a user without the promoter role with 403', () => {
    return request(app.getHttpServer())
      .put('/ticketing/events/e-1/ticket-types')
      .set('X-User-Id', 'u-1')
      .set('X-User-Roles', 'client')
      .expect(403);
  });
});
