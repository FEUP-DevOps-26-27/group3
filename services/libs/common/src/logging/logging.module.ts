import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { resolveCorrelationId } from './correlation-id';
import { logShippingStream } from './log-shipping';

/** Pretty one-line output for development; pino-pretty is a dev dependency. */
function prettyStream(): NodeJS.WritableStream {
  const pretty = require('pino-pretty') as typeof import('pino-pretty');
  return pretty({ singleLine: true });
}

/** Paths that are polled often and would only add noise to the logs. */
const QUIET_PATHS = ['/health/live', '/health/ready', '/metrics'];

/**
 * Structured JSON logs (pino), one line per request, each tagged with the
 * service name and the request's correlation id. In development the output
 * is pretty-printed instead. Lines from LOG_SHIP_LEVEL up are also sent to
 * Group 4's `system.logs` exchange (log aggregation), once MessagingModule
 * is connected.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isDev = config.get<string>('NODE_ENV') === 'development';
        const shipLevel = config.get<string>('LOG_SHIP_LEVEL', 'info');
        const streams = pino.multistream([
          { level: 'trace', stream: isDev ? prettyStream() : process.stdout },
          ...(shipLevel === 'silent'
            ? []
            : [{ level: shipLevel as pino.Level, stream: logShippingStream }]),
        ]);
        return {
          pinoHttp: [
            {
              level: config.get<string>('LOG_LEVEL', 'info'),
              base: { service: config.get<string>('SERVICE_NAME') },
              genReqId: resolveCorrelationId,
              customProps: (req) => ({ correlationId: req.id }),
              redact: ['req.headers.authorization', 'req.headers.cookie'],
              autoLogging: {
                ignore: (req) => QUIET_PATHS.includes(req.url ?? ''),
              },
            },
            streams,
          ],
        };
      },
    }),
  ],
})
export class LoggingModule {}
