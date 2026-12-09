import { SetMetadata } from '@nestjs/common';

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

/** What a handler gets besides the payload. */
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

export type MessageHandlerFn = (
  payload: unknown,
  context: MessageContext,
) => unknown;

export interface MessageSubscription {
  exchange: string;
  type: string;
}

export const ON_MESSAGE = Symbol('ON_MESSAGE');

/**
 * Marks a provider method as the handler of one message type. The service's
 * queue is bound to `exchange` with `type` as routing key on startup.
 * Handlers must be idempotent (NFR-4): a message can be delivered twice.
 *
 * @example
 * @OnMessage(Exchanges.BILLING, 'PaymentAuthorised')
 * handlePaymentAuthorised(payload: PaymentAuthorised, ctx: MessageContext) {}
 */
export const OnMessage = (exchange: string, type: string) =>
  SetMetadata<symbol, MessageSubscription>(ON_MESSAGE, { exchange, type });
