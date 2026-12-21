import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'node:crypto';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';
import { toLogRecord, type LogEntry } from '../logging/log-shipping';
import { Exchanges, type Envelope } from './messages';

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

  /**
   * Sends a log line to Group 4's `system.logs` exchange, with routing key
   * `g3.<service>.<level>`, e.g. `g3.billing.error`. Only while connected,
   * and without waiting: a log must never queue up in memory or block.
   * Group 4's Users service is its only reader and drops anything that is
   * not a `LogRecord` (their local-broker README, "Log records").
   */
  publishLog(entry: LogEntry): void {
    if (!this.isConnected()) {
      return;
    }
    const record = toLogRecord(entry, this.serviceName);
    const messageId = randomUUID();
    this.amqp
      .publish(
        Exchanges.SYSTEM_LOGS,
        `g3.${this.serviceName}.${record.level}`,
        {
          messageId,
          type: 'LogRecord',
          occurredAt: new Date(Number(entry.time) || Date.now()).toISOString(),
          schemaVersion: 1,
          payload: record,
        },
        {
          contentType: 'application/json',
          type: 'LogRecord',
          messageId,
          appId: this.serviceName,
        },
      )
      .catch(() => {
        // Dropped: stdout still has the line, and logging the failure would
        // only send another line here.
      });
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
