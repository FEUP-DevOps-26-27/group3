import {
  CanActivate,
  Controller,
  Get,
  INestApplication,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { MetricsModule } from './metrics.module';

class DenyGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Controller('things')
class ThingsController {
  @Get(':id')
  find(@Param('id', ParseIntPipe) id: number) {
    return { id };
  }

  @Post()
  @UseGuards(DenyGuard)
  create() {}
}

describe('MetricsModule', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ SERVICE_NAME: 'test-service' })],
        }),
        MetricsModule,
      ],
      controllers: [ThingsController],
    }).compile();
    app = moduleRef.createNestApplication<INestApplication<App>>({
      logger: false,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('exposes default metrics labelled with the service name', async () => {
    const res = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toMatch(
      /process_cpu_user_seconds_total\{service="test-service"\}/,
    );
  });

  it('records requests by route pattern with their real status', async () => {
    const server = app.getHttpServer();
    await request(server).get('/things/1').expect(200);
    await request(server).get('/things/abc').expect(400);
    await request(server).post('/things').expect(403);
    await request(server).get('/nope/123').expect(404);

    const { text } = await request(server).get('/metrics').expect(200);
    const series = text
      .split('\n')
      .filter((l) => l.startsWith('http_request_duration_seconds_count'));
    const find = (method: string, route: string, status: number) =>
      series.find(
        (l) =>
          l.includes(`method="${method}"`) &&
          l.includes(`route="${route}"`) &&
          l.includes(`status_code="${status}"`),
      );

    expect(find('GET', '/things/:id', 200)).toMatch(/ 1$/);
    expect(find('GET', '/things/:id', 400)).toMatch(/ 1$/);
    expect(find('POST', '/things', 403)).toMatch(/ 1$/);
    expect(find('GET', 'unmatched', 404)).toMatch(/ 1$/);
    // /metrics itself is not counted
    expect(series).toHaveLength(4);
  });

  it('counts requests and errors', async () => {
    const server = app.getHttpServer();
    const { text: before } = await request(server).get('/metrics');
    await request(server).get('/things/2').expect(200);
    await request(server).get('/things/xyz').expect(400);
    const { text } = await request(server).get('/metrics').expect(200);

    const value = (metrics: string, name: string, status: number) =>
      Number(
        metrics
          .split('\n')
          .find(
            (l) =>
              l.startsWith(`${name}{`) &&
              l.includes('route="/things/:id"') &&
              l.includes(`status_code="${status}"`),
          )
          ?.split(' ')
          .pop() ?? 0,
      );

    expect(
      value(text, 'http_requests_total', 200) -
        value(before, 'http_requests_total', 200),
    ).toBe(1);
    expect(
      value(text, 'http_request_errors_total', 400) -
        value(before, 'http_request_errors_total', 400),
    ).toBe(1);
    expect(value(text, 'http_request_errors_total', 200)).toBe(0);
  });
});
