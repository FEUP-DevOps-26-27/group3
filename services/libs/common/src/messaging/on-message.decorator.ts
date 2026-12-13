import { Logger } from '@nestjs/common';
import {
  RabbitSubscribe,
  type MessageErrorHandler,
} from '@golevelup/nestjs-rabbitmq';
import { InvalidMessageError, messageContext, QueuePrefixes } from './messages';

/** Deliveries of a failing message before it is dead-lettered. */
export const MAX_ATTEMPTS = 3;

const logger = new Logger('Messaging');

/**
 * Retries a failing handler by requeueing the message, up to MAX_ATTEMPTS.
 * Then, or at once for a message that can't be read, rejects it without
 * requeue, so the queue moves it to its dead-letter queue and it
 * doesn't block the messages behind it (design doc, section 4.5).
 */
export const retryThenDeadLetter: MessageErrorHandler = (
  channel,
  message,
  error,
) => {
  const context = messageContext(message);
  const giveUp =
    error instanceof InvalidMessageError || context.attempt >= MAX_ATTEMPTS;
  logger.warn({
    ...context,
    err: error,
    msg: giveUp ? 'Dead-lettering message' : 'Retrying message',
  });
  channel.nack(message, false, !giveUp);
};

export interface OnMessageOptions {
  /** Exchange of the producer, e.g. `Exchanges.BILLING` */
  exchange: string;
  /** Message type, which is the routing key, e.g. `PaymentAuthorised` */
  type: string;
  /** This service's queue for that type, e.g. `g3.ticketing.PaymentAuthorised` */
  queue: string;
}

/** Queues declared with `@OnMessage`, by prefix; each gets a `.dlq`. */
const queuesByPrefix = new Map<string, Set<string>>();

/** The queues of `@OnMessage` handlers whose name starts with the prefix. */
export function queuesWithPrefix(prefix: string): string[] {
  return [...(queuesByPrefix.get(prefix) ?? [])];
}

/** `<prefix>.dlx`, the dead-letter exchange of a queue prefix. */
export function deadLetterExchangeOf(prefix: string): string {
  return `${prefix}.dlx`;
}

function prefixOf(queue: string): string {
  const prefix = Object.values(QueuePrefixes).find((p) =>
    queue.startsWith(`${p}.`),
  );
  if (!prefix) {
    throw new Error(
      `Queue ${queue} must start with ${Object.values(QueuePrefixes).join(' or ')}`,
    );
  }
  return prefix;
}

/**
 * Handles one message type. On startup the queue is declared (durable,
 * quorum, dead-lettering to `<prefix>.dlx` with the queue's name as key)
 * and bound to the exchange with the type as routing key. The handler gets
 * the envelope's `payload` and the raw message, from which `messageContext()`
 * reads the message id and correlation id.
 *
 * Handlers must be idempotent (NFR-4): a message can be delivered twice.
 *
 * @example
 * @OnMessage({
 *   exchange: Exchanges.BILLING,
 *   type: 'PaymentAuthorised',
 *   queue: 'g3.ticketing.PaymentAuthorised',
 * })
 * async onPaymentAuthorised(data: PaymentAuthorised, message: ConsumeMessage) {}
 */
export const OnMessage = ({ exchange, type, queue }: OnMessageOptions) => {
  const prefix = prefixOf(queue);
  const queues = queuesByPrefix.get(prefix) ?? new Set<string>();
  queuesByPrefix.set(prefix, queues.add(queue));
  return RabbitSubscribe({
    exchange,
    routingKey: type,
    queue,
    queueOptions: {
      durable: true,
      arguments: {
        // Quorum queues count redeliveries, which bounds the retries.
        'x-queue-type': 'quorum',
        'x-dead-letter-exchange': deadLetterExchangeOf(prefix),
        'x-dead-letter-routing-key': queue,
      },
    },
    errorHandler: retryThenDeadLetter,
  });
};
