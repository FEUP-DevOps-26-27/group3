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
  /** Defaults to a new UUID; consumers use it to spot duplicates */
  messageId?: string;
  /** Version of the payload's schema. Default 1 */
  schemaVersion?: number;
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
   * Wraps the payload in the shared envelope and publishes it, persistent, with
   * its type as routing key. Resolves once the broker has confirmed the
   * message; while the broker is unreachable, messages wait in memory.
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
    await this.amqp.publish(this.exchange, type, envelope, {
      persistent: true,
      contentType: 'application/json',
      type,
      appId: this.serviceName,
      messageId: envelope.messageId,
      headers: options.correlationId
        ? { [CORRELATION_ID_HEADER]: options.correlationId }
        : {},
    });
  }
}
