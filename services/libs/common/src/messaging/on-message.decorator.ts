import { Logger } from '@nestjs/common';
import {
  RabbitSubscribe,
  type MessageErrorHandler,
} from '@golevelup/nestjs-rabbitmq';
import { InvalidMessageError, messageContext } from './messages';

/** Deliveries of a failing message before it is dead-lettered. */
export const MAX_ATTEMPTS = 3;

const logger = new Logger('Messaging');

/**
 * Retries a failing handler by requeueing the message, up to MAX_ATTEMPTS.
 * Then, or at once for a message that can't be read, rejects it without
 * requeue, so the broker's policy moves it to the dead-letter queue and it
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
  /** This service's queue for that type, e.g. `ticketing.PaymentAuthorised` */
  queue: string;
}

/**
 * Handles one message type. On startup the queue is declared (durable,
 * quorum) and bound to the exchange with the type as routing key. The
 * handler gets the envelope's `payload` and the raw message, from which
 * `messageContext()` reads the message id and correlation id.
 *
 * Handlers must be idempotent (NFR-4): a message can be delivered twice.
 *
 * @example
 * @OnMessage({
 *   exchange: Exchanges.BILLING,
 *   type: 'PaymentAuthorised',
 *   queue: 'ticketing.PaymentAuthorised',
 * })
 * async onPaymentAuthorised(payload: PaymentAuthorised, message: ConsumeMessage) {}
 */
export const OnMessage = ({ exchange, type, queue }: OnMessageOptions) =>
  RabbitSubscribe({
    exchange,
    routingKey: type,
    queue,
    queueOptions: {
      durable: true,
      // Quorum queues count redeliveries, which bounds the retries.
      arguments: { 'x-queue-type': 'quorum' },
    },
    errorHandler: retryThenDeadLetter,
  });
