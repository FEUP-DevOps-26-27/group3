import {
  DynamicModule,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import type { ReadinessCheck } from '../health/readiness-check';
import { setLogSink } from '../logging/log-shipping';
import { Exchanges, readEnvelope } from './messages';
import { deadLetterExchangeOf, queuesWithPrefix } from './on-message.decorator';
import { MESSAGING_EXCHANGE, MessagingService } from './messaging.service';

export interface MessagingOptions {
  /** Exchange the service publishes on, e.g. `Exchanges.TICKETING` */
  exchange: string;
  /** Start of the service's queue names, e.g. `QueuePrefixes.TICKETING` */
  queuePrefix: string;
  /** Exchanges of the producers it consumes from; checked, never declared */
  readsFrom?: string[];
}

/**
 * Reports whether RabbitMQ is reachable. Not critical: the shared broker is
 * only up in the integration week, and the outbox keeps the messages until
 * it is back, so the service stays ready without it.
 */
@Injectable()
export class BrokerReadinessCheck implements ReadinessCheck {
  readonly name = 'broker';
  readonly critical = false;

  constructor(private readonly messaging: MessagingService) {}

  isReady(): Promise<boolean> {
    return Promise.resolve(this.messaging.isConnected());
  }
}

/** Sends the service's log lines to `system.logs` (log aggregation). */
@Injectable()
export class LogShipper implements OnApplicationBootstrap, OnModuleDestroy {
  constructor(private readonly messaging: MessagingService) {}

  onApplicationBootstrap(): void {
    setLogSink((entry) => this.messaging.publishLog(entry));
  }

  onModuleDestroy(): void {
    setLogSink(undefined);
  }
}

/**
 * RabbitMQ messaging (design doc, section 4.3), on @golevelup/nestjs-rabbitmq,
 * following Group 4's broker rules: it declares only the service's own topic
 * exchange and its `<prefix>.dlx`, checks that the exchanges it reads from
 * exist, and gives each `@OnMessage` queue a `<queue>.dlq`. It reconnects on
 * its own and hands handlers the envelope's `data`. Global, so any provider
 * can inject `MessagingService` to publish.
 * Add `BrokerReadinessCheck` to `HealthModule.forRoot({ checks })`.
 */
@Module({})
export class MessagingModule {
  static forRoot({
    exchange,
    queuePrefix,
    readsFrom = [],
  }: MessagingOptions): DynamicModule {
    const deadLetters = deadLetterExchangeOf(queuePrefix);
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
            exchanges: [
              { name: exchange, type: 'topic', options: { durable: true } },
              { name: deadLetters, type: 'direct', options: { durable: true } },
              ...[...readsFrom, Exchanges.SYSTEM_LOGS]
                .filter((name) => name !== exchange)
                .map((name) => ({ name, createExchangeIfNotExists: false })),
            ],
            // Read here, at start-up, once every handler is decorated.
            queues: queuesWithPrefix(queuePrefix).map((queue) => ({
              name: `${queue}.dlq`,
              exchange: deadLetters,
              routingKey: queue,
              options: {
                durable: true,
                arguments: { 'x-queue-type': 'quorum' },
              },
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
        LogShipper,
      ],
      exports: [RabbitMQModule, MessagingService],
    };
  }
}
