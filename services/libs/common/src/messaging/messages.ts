import type { ConsumeMessage } from 'amqplib';
import { CORRELATION_ID_HEADER } from '../logging/correlation-id';

/**
 * Exchanges we publish on or read from (design doc, section 4.3). Each
 * producer owns one durable topic exchange and uses the message type as
 * routing key. They exist on Group 4's broker: we only declare our own.
 */
export const Exchanges = {
  TICKETING: 'ticketing.events',
  BILLING: 'billing.events',
  /** Promoters and Events (Group 2) */
  EVENTS: 'events',
  /** Places (Group 5) */
  PLACES: 'places',
  /** Log events, read by Group 4 only */
  SYSTEM_LOGS: 'system.logs',
} as const;

/**
 * Group 4's broker only lets each service create queues and exchanges
 * starting with its prefix; dead letters go to `<prefix>.dlx`.
 */
export const QueuePrefixes = {
  TICKETING: 'g3.ticketing',
  BILLING: 'g3.billing',
} as const;

/**
 * The body of every message, as agreed with Groups 1, 2 and 5: common
 * fields at the top, the message's own data in `payload`. Group 2 publishes
 * it and Group 1 reads it, so we keep it rather than Group 4's suggestion.
 */
export interface Envelope<T = unknown> {
  /** UUID, unique per message; use it to spot duplicates */
  messageId: string;
  /** Same as the routing key, e.g. `TicketsIssued` */
  type: string;
  /** ISO 8601, UTC, with milliseconds */
  occurredAt: string;
  /** Version of the payload's schema, bumped on breaking changes */
  schemaVersion: number;
  payload: T;
}

/** Thrown for a body that can never be handled, so it is dead-lettered at once. */
export class InvalidMessageError extends Error {}

/**
 * Reads the envelope of a message. Also reads the envelope of Group 4's
 * guide (`eventId`, `version`, `data`), and takes a JSON object with
 * neither `payload` nor `data` as the payload itself.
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
  if ('payload' in body) return body as Partial<Envelope>;
  if ('data' in body) {
    const g4 = body as {
      eventId?: string;
      type?: string;
      occurredAt?: string;
      version?: number;
      data: unknown;
    };
    return {
      messageId: g4.eventId,
      type: g4.type,
      occurredAt: g4.occurredAt,
      schemaVersion: g4.version,
      payload: g4.data,
    };
  }
  return { payload: body };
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
