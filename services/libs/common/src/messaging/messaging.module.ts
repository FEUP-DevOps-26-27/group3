import { DynamicModule, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import type { ReadinessCheck } from '../health/readiness-check';
import { readEnvelope } from './messages';
import { MESSAGING_EXCHANGE, MessagingService } from './messaging.service';

export interface MessagingOptions {
  /** Exchange the service publishes on, e.g. `Exchanges.TICKETING` */
  exchange: string;
  /** Exchanges of the producers it consumes from; declared if missing */
  readsFrom?: string[];
}

/** Readiness check: the service is not ready while RabbitMQ is unreachable. */
@Injectable()
export class BrokerReadinessCheck implements ReadinessCheck {
  readonly name = 'broker';

  constructor(private readonly messaging: MessagingService) {}

  isReady(): Promise<boolean> {
    return Promise.resolve(this.messaging.isConnected());
  }
}

/**
 * RabbitMQ messaging (design doc, section 4.3), on @golevelup/nestjs-rabbitmq.
 * Declares the exchanges as durable topic exchanges, reconnects on its own,
 * and hands `@OnMessage` handlers the envelope's payload. Global, so any
 * provider can inject `MessagingService` to publish.
 * Add `BrokerReadinessCheck` to `HealthModule.forRoot({ checks })`.
 */
@Module({})
export class MessagingModule {
  static forRoot({
    exchange,
    readsFrom = [],
  }: MessagingOptions): DynamicModule {
    return {
      module: MessagingModule,
      global: true,
      imports: [
        RabbitMQModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (config: ConfigService) => ({
            uri: config.getOrThrow<string>('RABBITMQ_URL'),
            connectionManagerOptions: {
              connectionOptions: {
                clientProperties: {
                  connection_name: config.getOrThrow<string>('SERVICE_NAME'),
                },
              },
            },
            exchanges: [exchange, ...readsFrom].map((name) => ({
              name,
              type: 'topic',
              options: { durable: true },
            })),
            prefetchCount: 10,
            // Start even while the broker is down; readiness says DOWN and
            // the handlers are set up once it connects.
            connectionInitOptions: { wait: false },
            deserializer: (content: Buffer) => readEnvelope(content).payload,
          }),
        }),
      ],
      providers: [
        { provide: MESSAGING_EXCHANGE, useValue: exchange },
        MessagingService,
      ],
      exports: [RabbitMQModule, MessagingService],
    };
  }
}
