import { Logger } from '@nestjs/common';
import type { Channel, ConsumeMessage } from 'amqplib';
import {
  Exchanges,
  InvalidMessageError,
  messageContext,
  readEnvelope,
} from './messages';
import {
  OnMessage,
  queuesWithPrefix,
  retryThenDeadLetter,
} from './on-message.decorator';

function delivery(
  content: string,
  headers: Record<string, unknown> = {},
): ConsumeMessage {
  return {
    content: Buffer.from(content),
    fields: { exchange: Exchanges.BILLING, routingKey: 'PaymentAuthorised' },
    properties: { messageId: 'amqp-id', headers },
  } as unknown as ConsumeMessage;
}

const envelope = JSON.stringify({
  eventId: 'm-1',
  type: 'PaymentAuthorised',
  version: 1,
  occurredAt: '2026-12-20T21:00:00.000Z',
  source: 'billing',
  data: { paymentId: 'p-1' },
});

describe('readEnvelope', () => {
  it('reads the shared envelope', () => {
    expect(readEnvelope(Buffer.from(envelope)).data).toEqual({
      paymentId: 'p-1',
    });
  });

  it('takes a body without envelope as the data', () => {
    expect(readEnvelope(Buffer.from('{"a":1}'))).toEqual({ data: { a: 1 } });
  });

  it.each(['not json', '[1]', 'null'])('refuses %s', (body) => {
    expect(() => readEnvelope(Buffer.from(body))).toThrow(InvalidMessageError);
  });
});

describe('messageContext', () => {
  it('reads the ids from the envelope and headers', () => {
    expect(
      messageContext(delivery(envelope, { 'x-correlation-id': 'order-42' })),
    ).toEqual({
      type: 'PaymentAuthorised',
      exchange: Exchanges.BILLING,
      eventId: 'm-1',
      occurredAt: '2026-12-20T21:00:00.000Z',
      version: 1,
      source: 'billing',
      correlationId: 'order-42',
      attempt: 1,
    });
  });

  it('counts requeues and failed deliveries as earlier attempts', () => {
    expect(
      messageContext(delivery(envelope, { 'x-acquired-count': 2 })).attempt,
    ).toBe(3);
    expect(
      messageContext(delivery(envelope, { 'x-delivery-count': 1 })).attempt,
    ).toBe(2);
  });
});

describe('retryThenDeadLetter', () => {
  const channel = { nack: jest.fn() };
  const handle = (message: ConsumeMessage, error: unknown) =>
    retryThenDeadLetter(channel as unknown as Channel, message, error);

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => channel.nack.mockReset());

  it('requeues a message that may still succeed', async () => {
    const message = delivery(envelope, { 'x-acquired-count': 1 });
    await handle(message, new Error('database down'));
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
  });

  it('dead-letters a message after the last attempt', async () => {
    const message = delivery(envelope, { 'x-acquired-count': 2 });
    await handle(message, new Error('database down'));
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('dead-letters a message that cannot be read at once', async () => {
    const message = delivery('not json');
    await handle(message, new InvalidMessageError('Message is not valid JSON'));
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });
});

describe('OnMessage', () => {
  it('registers the queue under its prefix, for its dead-letter queue', () => {
    OnMessage({ exchange: 'events', type: 'X', queue: 'g3.billing.test-x' });
    expect(queuesWithPrefix('g3.billing')).toContain('g3.billing.test-x');
  });

  it("refuses a queue outside the group's prefixes", () => {
    expect(() =>
      OnMessage({ exchange: 'events', type: 'X', queue: 'billing.X' }),
    ).toThrow(/must start with/);
  });
});
