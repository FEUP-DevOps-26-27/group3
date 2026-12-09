import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import amqp, {
  type AmqpConnectionManager,
  type ChannelWrapper,
} from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';
import { MessageDispatcher } from './message-dispatcher';
import {
  Envelope,
  MessageHandlerFn,
  MessageSubscription,
  ON_MESSAGE,
} from './messages';
import { MESSAGING_OPTIONS, type MessagingOptions } from './messaging.options';

export interface PublishOptions {
  /** Carry the id of the request or message that caused this one */
  correlationId?: string;
  /** Defaults to a new UUID; consumers may use it to spot duplicates */
  messageId?: string;
  /** Version of the payload's schema. Default 1 */
  schemaVersion?: number;
}

/**
 * The service's connection to RabbitMQ. It reconnects on its own, declares
 * the service's exchange and queue on every (re)connection, and binds the
 * queue to the message types that `@OnMessage` handlers ask for.
 */
@Injectable()
export class MessagingService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('Messaging');
  private readonly dispatcher: MessageDispatcher;
  private readonly connection: AmqpConnectionManager;
  private readonly channel: ChannelWrapper;
  private readonly serviceName: string;

  constructor(
    @Inject(MESSAGING_OPTIONS) private readonly options: MessagingOptions,
    config: ConfigService,
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
  ) {
    this.serviceName = config.getOrThrow<string>('SERVICE_NAME');
    this.dispatcher = new MessageDispatcher(options.maxAttempts ?? 3);
    this.connection = amqp.connect(config.getOrThrow<string>('RABBITMQ_URL'), {
      connectionOptions: {
        clientProperties: { connection_name: this.serviceName },
      },
    });
    this.connection.on('connect', () =>
      this.logger.log('Connected to RabbitMQ'),
    );
    this.connection.on('disconnect', ({ err }) =>
      this.logger.warn({ err, msg: 'Disconnected from RabbitMQ' }),
    );
    this.channel = this.connection.createChannel({
      name: this.serviceName,
      publishTimeout: 10_000,
      setup: (channel: ConfirmChannel) =>
        channel.assertExchange(options.exchange, 'topic', { durable: true }),
    });
  }

  /** True while the connection to the broker is open. */
  isConnected(): boolean {
    return this.connection.isConnected();
  }

  /**
   * Publishes a message on the service's exchange, with its type as routing
   * key, and resolves once the broker has confirmed it. While the broker is
   * unreachable, messages wait in memory until it comes back (or time out).
   */
  async publish(
    type: string,
    payload: unknown,
    options: PublishOptions = {},
  ): Promise<void> {
    const envelope: Envelope = {
      messageId: options.messageId ?? randomUUID(),
      type,
      occurredAt: new Date().toISOString(),
      schemaVersion: options.schemaVersion ?? 1,
      payload,
    };
    await this.channel.publish(
      this.options.exchange,
      type,
      Buffer.from(JSON.stringify(envelope)),
      {
        persistent: true,
        contentType: 'application/json',
        type,
        appId: this.serviceName,
        messageId: envelope.messageId,
        headers: options.correlationId
          ? { [CORRELATION_ID_HEADER]: options.correlationId }
          : {},
      },
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    const subscriptions = this.registerHandlers();
    if (subscriptions.length === 0) {
      return;
    }
    const { queue, prefetch = 10 } = this.options;
    // Not awaited: the service starts even while the broker is down, and
    // the consumer is set up as soon as it connects (readiness says DOWN
    // until then).
    void this.channel.addSetup(async (channel: ConfirmChannel) => {
      // Quorum queues count redeliveries, which bounds the retries.
      await channel.assertQueue(queue, {
        durable: true,
        arguments: { 'x-queue-type': 'quorum' },
      });
      for (const { exchange, type } of subscriptions) {
        await channel.assertExchange(exchange, 'topic', { durable: true });
        await channel.bindQueue(queue, exchange, type);
      }
      await channel.prefetch(prefetch);
      await channel.consume(queue, (message) => void this.onMessage(message));
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel.close();
    if (this.connection.isConnected()) {
      await this.connection.close();
    } else {
      // While a connection attempt is in flight, close() only resolves after
      // the next retry delay (5 s), so shutdown does not wait for it.
      void this.connection.close();
    }
  }

  private async onMessage(message: ConsumeMessage | null): Promise<void> {
    if (!message) {
      return; // the broker cancelled the consumer; it is set up again on reconnect
    }
    const outcome = await this.dispatcher.dispatch(message);
    if (outcome === 'ack') {
      this.channel.ack(message);
    } else {
      this.channel.nack(message, false, outcome === 'retry');
    }
  }

  /** Finds every `@OnMessage` method and registers it with the dispatcher. */
  private registerHandlers(): MessageSubscription[] {
    const subscriptions: MessageSubscription[] = [];
    for (const wrapper of this.discovery.getProviders()) {
      const instance: unknown = wrapper.instance;
      if (!instance || typeof instance !== 'object') {
        continue;
      }
      const prototype = Object.getPrototypeOf(instance) as object;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const method = (instance as Record<string, unknown>)[name];
        if (typeof method !== 'function') {
          continue;
        }
        const subscription = Reflect.getMetadata(ON_MESSAGE, method) as
          MessageSubscription | undefined;
        if (!subscription) {
          continue;
        }
        const handler = (method as MessageHandlerFn).bind(instance);
        this.dispatcher.register(
          subscription.exchange,
          subscription.type,
          handler,
        );
        subscriptions.push(subscription);
      }
    }
    return subscriptions;
  }
}
