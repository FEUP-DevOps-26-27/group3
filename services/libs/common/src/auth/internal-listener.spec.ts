import { Controller, Get, Req, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import type { AddressInfo } from 'node:net';
import { isInternal } from './access';
import { listenInternal } from './internal-listener';

@Controller('where')
class WhereController {
  @Get()
  where(@Req() req: Request): { internal: boolean } {
    return { internal: isInternal(req) };
  }
}

async function start(internalPort?: number): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        load: [() => ({ INTERNAL_PORT: internalPort })],
      }),
    ],
    controllers: [WhereController],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  return app;
}

async function where(port: number): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${port}/where`);
  return response.json();
}

describe('listenInternal', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
  });

  it('serves the same routes on the internal port, marked internal', async () => {
    app = await start(0);
    const internal = await listenInternal(app);
    const publicPort = (app.getHttpServer().address() as AddressInfo).port;
    const internalPort = (internal!.address() as AddressInfo).port;

    await expect(where(publicPort)).resolves.toEqual({ internal: false });
    await expect(where(internalPort)).resolves.toEqual({ internal: true });
  });

  it('closes the internal port with the app', async () => {
    app = await start(0);
    const internal = await listenInternal(app);
    await app.close();
    app = undefined;
    expect(internal!.listening).toBe(false);
  });

  it('does nothing without INTERNAL_PORT', async () => {
    app = await start();
    await expect(listenInternal(app)).resolves.toBeUndefined();
  });
});
