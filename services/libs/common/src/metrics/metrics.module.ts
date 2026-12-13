import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  makeCounterProvider,
  makeHistogramProvider,
  PrometheusModule,
} from '@willsoto/nestjs-prometheus';
import {
  HTTP_DURATION_METRIC,
  HTTP_ERRORS_METRIC,
  HTTP_REQUESTS_METRIC,
  HttpMetricsMiddleware,
} from './http-metrics.middleware';

/**
 * Prometheus metrics at GET /metrics: the default Node.js process metrics,
 * the duration of every HTTP request (health and metrics polls excluded),
 * plus any metric a service registers with the `make*Provider` helpers.
 * Every series is labelled with the service name, so the two services can
 * be told apart on a shared dashboard.
 */
@Module({
  imports: [
    PrometheusModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        defaultLabels: { service: config.get<string>('SERVICE_NAME') },
      }),
    }),
  ],
  providers: [
    makeHistogramProvider({
      name: HTTP_DURATION_METRIC,
      help: 'Duration of HTTP requests in seconds',
      labelNames: ['method', 'route', 'status_code'],
    }),
    makeCounterProvider({
      name: HTTP_REQUESTS_METRIC,
      help: 'HTTP requests handled',
      labelNames: ['method', 'route', 'status_code'],
    }),
    makeCounterProvider({
      name: HTTP_ERRORS_METRIC,
      help: 'HTTP requests answered with a 4xx or 5xx status',
      labelNames: ['method', 'route', 'status_code'],
    }),
  ],
  exports: [PrometheusModule],
})
export class MetricsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(HttpMetricsMiddleware)
      .exclude('metrics', 'health/{*path}')
      .forRoutes('{*path}');
  }
}
