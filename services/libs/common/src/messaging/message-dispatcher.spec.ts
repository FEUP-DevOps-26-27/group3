import { Logger } from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import { MessageDispatcher } from './message-dispatcher';
import { Exchanges } from './messages';

function delivery(
  type: string,
  content: string,
  headers: Record<string, unknown> = {},
): ConsumeMessage {
  return {
    content: Buffer.from(content),
    fields: { exchange: Exchanges.BILLING, routingKey: type },
    properties: { messageId: 'm-1', headers },
  } as unknown as ConsumeMessage;
}

describe('MessageDispatcher', () => {
  let dispatcher: MessageDispatcher;
  const handler = jest.fn();

  beforeAll(() => Logger.overrideLogger(false));

  beforeEach(() => {
    handler.mockReset();
    dispatcher = new MessageDispatcher(3);
    dispatcher.register(Exchanges.BILLING, 'PaymentAuthorised', handler);
  });

  it('passes the payload and context to the handler and acks', async () => {
    const envelope = {
      messageId: 'm-2',
      type: 'PaymentAuthorised',
      occurredAt: '2026-12-20T21:00:00.000Z',
      schemaVersion: 1,
      payload: { paymentId: 'p-1' },
    };
    const outcome = await dispatcher.dispatch(
      delivery('PaymentAuthorised', JSON.stringify(envelope), {
        'x-correlation-id': 'order-42',
      }),
    );
    expect(outcome).toBe('ack');
    expect(handler).toHaveBeenCalledWith(
      { paymentId: 'p-1' },
      {
        type: 'PaymentAuthorised',
        exchange: Exchanges.BILLING,
        messageId: 'm-2',
        occurredAt: '2026-12-20T21:00:00.000Z',
        schemaVersion: 1,
        correlationId: 'order-42',
        attempt: 1,
      },
    );
  });

  it('takes a body without envelope as the payload', async () => {
    await dispatcher.dispatch(delivery('PaymentAuthorised', '{"a":1}'));
    expect(handler).toHaveBeenCalledWith(
      { a: 1 },
      expect.objectContaining({ messageId: 'm-1' }),
    );
  });

  it('retries a failing handler', async () => {
    handler.mockRejectedValue(new Error('database down'));
    const outcome = await dispatcher.dispatch(
      delivery('PaymentAuthorised', '{}', { 'x-acquired-count': 1 }),
    );
    expect(outcome).toBe('retry');
  });

  it('dead-letters a message after the last attempt', async () => {
    handler.mockRejectedValue(new Error('database down'));
    const outcome = await dispatcher.dispatch(
      delivery('PaymentAuthorised', '{}', { 'x-acquired-count': 2 }),
    );
    expect(outcome).toBe('reject');
  });

  it('dead-letters a message that is not JSON without calling the handler', async () => {
    const outcome = await dispatcher.dispatch(
      delivery('PaymentAuthorised', 'not json'),
    );
    expect(outcome).toBe('reject');
    expect(handler).not.toHaveBeenCalled();
  });

  it('dead-letters a message type nobody handles', async () => {
    const outcome = await dispatcher.dispatch(delivery('Unknown', '{}'));
    expect(outcome).toBe('reject');
  });

  it('refuses two handlers for the same message type', () => {
    expect(() =>
      dispatcher.register(Exchanges.BILLING, 'PaymentAuthorised', jest.fn()),
    ).toThrow();
  });
});
