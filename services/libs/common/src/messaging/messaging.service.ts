import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'node:crypto';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';
import type { Envelope } from './messages';

export const MESSAGING_EXCHANGE = Symbol('MESSAGING_EXCHANGE');

export interface PublishOptions {
  /** Carry the id of the request or message that caused this one */
  correlationId?: string;
  /** The envelope's `eventId`. Defaults to a new UUID; consumers use it to spot duplicates */
  eventId?: string;
  /** Version of the data's schema. Default 1 */
  version?: number;
}

/** Publishes the service's messages on its own exchange. */
@Injectable()
export class MessagingService {
  private readonly serviceName: string;

  constructor(
    private readonly amqp: AmqpConnection,
    @Inject(MESSAGING_EXCHANGE) private readonly exchange: string,
    config: ConfigService,
  ) {
    this.serviceName = config.getOrThrow<string>('SERVICE_NAME');
  }

  /** True while the connection to the broker is open. */
  isConnected(): boolean {
    return this.amqp.connected;
  }

  /**
   * Wraps the data in the shared envelope and publishes it, persistent, with
   * its type as routing key. Resolves once the broker has confirmed the
   * message; while the broker is unreachable, messages wait in memory.
   */
  async publish(
    type: string,
    data: unknown,
    options: PublishOptions = {},
  ): Promise<void> {
    const envelope: Envelope = {
      eventId: options.eventId ?? randomUUID(),
      type,
      version: options.version ?? 1,
      occurredAt: new Date().toISOString(),
      source: this.serviceName,
      data,
    };
    await this.amqp.publish(this.exchange, type, envelope, {
      persistent: true,
      contentType: 'application/json',
      type,
      appId: this.serviceName,
      messageId: envelope.eventId,
      headers: options.correlationId
        ? { [CORRELATION_ID_HEADER]: options.correlationId }
        : {},
    });
  }
}
