import { Logger } from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';
import type { Envelope, MessageContext, MessageHandlerFn } from './messages';

/**
 * What to do with a delivery: `ack` it, `retry` it (requeue), or `reject`
 * it without requeueing, so the broker's policy dead-letters it.
 */
export type Outcome = 'ack' | 'retry' | 'reject';

/**
 * Runs the handler of each delivery and decides its outcome. A handler that
 * keeps failing is retried until `maxAttempts`, then the message is rejected
 * so it doesn't block the messages behind it (design doc, section 4.5).
 */
export class MessageDispatcher {
  private readonly logger = new Logger('Messaging');
  private readonly handlers = new Map<string, MessageHandlerFn>();

  constructor(private readonly maxAttempts: number) {}

  register(exchange: string, type: string, handler: MessageHandlerFn): void {
    const key = keyOf(exchange, type);
    if (this.handlers.has(key)) {
      throw new Error(`Two handlers for ${type} on ${exchange}`);
    }
    this.handlers.set(key, handler);
  }

  get size(): number {
    return this.handlers.size;
  }

  async dispatch(message: ConsumeMessage): Promise<Outcome> {
    const { exchange, routingKey: type } = message.fields;
    const log = {
      type,
      exchange,
      messageId: message.properties.messageId as string | undefined,
      correlationId: header(message, CORRELATION_ID_HEADER),
      attempt: earlierDeliveries(message) + 1,
    };

    const handler = this.handlers.get(keyOf(exchange, type));
    if (!handler) {
      this.logger.warn({ ...log, msg: 'No handler for message' });
      return 'reject';
    }

    const envelope = parseEnvelope(message.content);
    if (!envelope) {
      this.logger.warn({ ...log, msg: 'Message is not a JSON envelope' });
      return 'reject';
    }
    log.messageId = envelope.messageId ?? log.messageId;
    const { payload } = envelope;
    const context: MessageContext = {
      ...log,
      occurredAt: envelope.occurredAt,
      schemaVersion: envelope.schemaVersion,
    };

    try {
      await handler(payload, context);
      this.logger.debug({ ...log, msg: 'Message handled' });
      return 'ack';
    } catch (err) {
      const giveUp = context.attempt >= this.maxAttempts;
      this.logger.error({
        ...log,
        err,
        msg: giveUp
          ? 'Message handler failed, dead-lettering'
          : 'Message handler failed, retrying',
      });
      return giveUp ? 'reject' : 'retry';
    }
  }
}

function keyOf(exchange: string, type: string): string {
  return `${exchange}\u0000${type}`;
}

/**
 * Reads the shared envelope. A body without `payload` (a group that does
 * not wrap its messages) is taken as the payload itself.
 */
function parseEnvelope(content: Buffer): Partial<Envelope> | undefined {
  let body: unknown;
  try {
    body = JSON.parse(content.toString('utf8'));
  } catch {
    return undefined;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return undefined;
  }
  return 'payload' in body ? (body as Partial<Envelope>) : { payload: body };
}

/**
 * Quorum queues count the earlier deliveries of a message: RabbitMQ 4 puts
 * the requeues in `x-acquired-count` and the failed deliveries (e.g. the
 * consumer died) in `x-delivery-count`.
 */
function earlierDeliveries(message: ConsumeMessage): number {
  const headers = message.properties.headers ?? {};
  return Math.max(
    Number(headers['x-acquired-count'] ?? 0),
    Number(headers['x-delivery-count'] ?? 0),
  );
}

function header(message: ConsumeMessage, name: string): string | undefined {
  const value: unknown = message.properties.headers?.[name];
  return typeof value === 'string' ? value : undefined;
}
