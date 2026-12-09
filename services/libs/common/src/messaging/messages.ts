import type { ConsumeMessage } from 'amqplib';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';

/**
 * Exchanges we publish on or read from (design doc, section 4.3). Each
 * producer owns one durable topic exchange and uses the message type as
 * routing key.
 */
export const Exchanges = {
  TICKETING: 'ticketing.events',
  BILLING: 'billing.events',
  /** Promoters and Events (Group 2) */
  EVENTS: 'events',
  /** Places (Group 5) */
  PLACES: 'places',
} as const;

/**
 * The body of every message, shared with the other groups: common fields
 * at the top, the message's own data in `payload`.
 */
export interface Envelope<T = unknown> {
  /** UUID v4, unique per message; use it to spot duplicates */
  messageId: string;
  /** Same as the routing key, e.g. `TicketsIssued` */
  type: string;
  /** ISO 8601, UTC, with milliseconds */
  occurredAt: string;
  schemaVersion: number;
  payload: T;
}

/** Thrown for a body that can never be handled, so it is dead-lettered at once. */
export class InvalidMessageError extends Error {}

/**
 * Reads the envelope of a message. A JSON object without `payload` (from a
 * group that does not wrap its messages) is taken as the payload itself.
 */
export function readEnvelope(content: Buffer): Partial<Envelope> {
  let body: unknown;
  try {
    body = JSON.parse(content.toString('utf8'));
  } catch {
    throw new InvalidMessageError('Message is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new InvalidMessageError('Message is not a JSON object');
  }
  return 'payload' in body ? (body as Partial<Envelope>) : { payload: body };
}

/** What a handler may want to know besides the payload. */
export interface MessageContext {
  /** The message type, which is also its routing key, e.g. `PaymentAuthorised` */
  type: string;
  /** Exchange it was published on */
  exchange: string;
  messageId?: string;
  occurredAt?: string;
  schemaVersion?: number;
  /** Pass it on to the messages the handler publishes */
  correlationId?: string;
  /** 1 on the first delivery, then 2, 3... while the handler keeps failing */
  attempt: number;
}

/**
 * Builds the context of a delivery. Handlers get the raw message as their
 * second argument:
 *
 * @example
 * handle(payload: PaymentAuthorised, message: ConsumeMessage) {
 *   const { messageId, correlationId } = messageContext(message);
 * }
 */
export function messageContext(message: ConsumeMessage): MessageContext {
  let envelope: Partial<Envelope> = {};
  try {
    envelope = readEnvelope(message.content);
  } catch {
    // Context still useful for logging a message that cannot be read.
  }
  const correlationId: unknown =
    message.properties.headers?.[CORRELATION_ID_HEADER];
  return {
    type: message.fields.routingKey,
    exchange: message.fields.exchange,
    messageId:
      envelope.messageId ??
      (message.properties.messageId as string | undefined),
    occurredAt: envelope.occurredAt,
    schemaVersion: envelope.schemaVersion,
    correlationId:
      typeof correlationId === 'string' ? correlationId : undefined,
    attempt: earlierDeliveries(message) + 1,
  };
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
