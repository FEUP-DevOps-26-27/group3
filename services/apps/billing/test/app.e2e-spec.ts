import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { ProblemDetailsFilter, TOKEN_VERIFIER } from '@app/common';
import { BillingModule } from './../src/billing.module';

describe('BillingModule (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [BillingModule],
    })
      // Gateway tokens are checked in the verifier's own tests; here a
      // token is just the caller's roles.
      .overrideProvider(TOKEN_VERIFIER)
      .useValue({
        verify: (token: string) =>
          Promise.resolve({ userId: 'u-1', roles: token.split(',') }),
      })
      .compile();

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

  it('refuses a request without a token with 401', () => {
    return request(app.getHttpServer())
      .get('/billing/invoices/me')
      .expect(401)
      .expect('content-type', /application\/problem\+json/);
  });

  it('ignores identity headers sent without a token', () => {
    return request(app.getHttpServer())
      .get('/billing/invoices/me')
      .set('X-User-Id', 'u-1')
      .set('X-User-Roles', 'client')
      .expect(401);
  });

  it('refuses a user without the promoter role with 403', () => {
    return request(app.getHttpServer())
      .get('/billing/venue-charges/me')
      .set('Authorization', 'Bearer client')
      .expect(403);
  });
});
