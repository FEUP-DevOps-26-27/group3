import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from '@prometheus-io/client';
import {
  Controller,
  DynamicModule,
  Get,
  Header,
  Inject,
  Module,
} from '@nestjs/common';

const registry = new Registry();
let hasCollectedDefaultMetrics = false;

const metricToken = (name: string) => `PROM_METRIC_${name}`;

@Controller()
class MetricsController {
  @Get('metrics')
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  metrics(): Promise<string> {
    return registry.metrics();
  }
}

@Module({})
export class PrometheusModule {
  static registerAsync(options: {
    inject?: unknown[];
    useFactory: (...args: unknown[]) => { defaultLabels?: Record<string, string> };
  }): DynamicModule {
    return {
      module: PrometheusModule,
      global: true,
      providers: [
        {
          provide: 'PROMETHEUS_OPTIONS',
          inject: options.inject ?? [],
          useFactory: (...args: unknown[]) => {
            const config = options.useFactory(...args) ?? {};
            registry.setDefaultLabels(config.defaultLabels ?? {});
            if (!hasCollectedDefaultMetrics) {
              collectDefaultMetrics({ register: registry });
              hasCollectedDefaultMetrics = true;
            }
            return config;
          },
        },
      ],
      controllers: [MetricsController],
      exports: ['PROMETHEUS_OPTIONS'],
    };
  }
}

export function makeHistogramProvider(options: {
  name: string;
  help: string;
  labelNames: string[];
}) {
  return {
    provide: metricToken(options.name),
    useFactory: () => {
      const existing = registry.getSingleMetric(options.name);
      if (existing) {
        return existing;
      }
      return new Histogram({
        name: options.name,
        help: options.help,
        labelNames: options.labelNames,
        registers: [registry],
      });
    },
  };
}

export function makeCounterProvider(options: {
  name: string;
  help: string;
  labelNames: string[];
}) {
  return {
    provide: metricToken(options.name),
    useFactory: () => {
      const existing = registry.getSingleMetric(options.name);
      if (existing) {
        return existing;
      }
      return new Counter({
        name: options.name,
        help: options.help,
        labelNames: options.labelNames,
        registers: [registry],
      });
    },
  };
}

export function InjectMetric(name: string) {
  return Inject(metricToken(name));
}
