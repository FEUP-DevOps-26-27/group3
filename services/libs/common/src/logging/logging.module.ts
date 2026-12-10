import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { resolveCorrelationId } from './correlation-id';

/** Paths that are polled often and would only add noise to the logs. */
const QUIET_PATHS = ['/health/live', '/health/ready', '/metrics'];

/**
 * Structured JSON logs (pino), one line per request, each tagged with the
 * service name and the request's correlation id. In development the output
 * is pretty-printed instead.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isDev = config.get<string>('NODE_ENV') === 'development';
        return {
          pinoHttp: {
            level: config.get<string>('LOG_LEVEL', 'info'),
            base: { service: config.get<string>('SERVICE_NAME') },
            genReqId: resolveCorrelationId,
            customProps: (req) => ({ correlationId: req.id }),
            redact: ['req.headers.authorization', 'req.headers.cookie'],
            autoLogging: {
              ignore: (req) => QUIET_PATHS.includes(req.url ?? ''),
            },
            transport: isDev
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
          },
        };
      },
    }),
  ],
})
export class LoggingModule {}
