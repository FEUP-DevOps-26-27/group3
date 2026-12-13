import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createServer, type RequestListener, type Server } from 'node:http';
import { markInternal } from './access';

/**
 * Serves the same app on INTERNAL_PORT, marking each request as internal,
 * so routes that allow it accept `X-Service-Name` there (see `Access`).
 * Like a second connector on one Tomcat: same routes, other port. The port
 * is meant for the private network only, so the header can't be forged
 * from the internet. Closed with the app. Does nothing if the port is unset.
 */
export async function listenInternal(
  app: INestApplication,
): Promise<Server | undefined> {
  const port = app.get(ConfigService).get<number>('INTERNAL_PORT');
  if (port === undefined) return undefined;
  const handler = app.getHttpAdapter().getInstance() as RequestListener;
  const server = createServer((req, res) => {
    markInternal(req);
    handler(req, res);
  });
  (app.getHttpServer() as Server).on('close', () => server.close());
  await new Promise<void>((resolve) => server.listen(port, resolve));
  return server;
}
