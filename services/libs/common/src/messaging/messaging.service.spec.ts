import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { ConfigService } from '@nestjs/config';
import { MessagingService } from './messaging.service';

describe('MessagingService', () => {
  const amqp = {
    connected: true,
    publish: jest.fn().mockResolvedValue(true),
  };
  const service = new MessagingService(
    amqp as unknown as AmqpConnection,
    'billing.events',
    new ConfigService({ SERVICE_NAME: 'billing' }),
  );

  beforeEach(() => {
    amqp.connected = true;
    amqp.publish.mockClear();
  });

  it('publishes the shared envelope, persistent, with the type as key', async () => {
    await service.publish(
      'PaymentCaptured',
      { paymentId: 'p-1' },
      { messageId: 'e-1' },
    );
    expect(amqp.publish).toHaveBeenCalledWith(
      'billing.events',
      'PaymentCaptured',
      expect.objectContaining({
        messageId: 'e-1',
        type: 'PaymentCaptured',
        schemaVersion: 1,
        payload: { paymentId: 'p-1' },
      }),
      expect.objectContaining({ persistent: true, messageId: 'e-1' }),
    );
  });

  it('sends log lines to system.logs as Group 4 LogRecords', () => {
    service.publishLog({
      level: 50,
      time: 1000,
      msg: 'boom',
      correlationId: 'c-1',
    });
    expect(amqp.publish).toHaveBeenCalledWith(
      'system.logs',
      'g3.billing.error',
      expect.objectContaining({
        messageId: expect.any(String),
        type: 'LogRecord',
        occurredAt: '1970-01-01T00:00:01.000Z',
        schemaVersion: 1,
        payload: {
          group: 'g3',
          service: 'billing',
          level: 'error',
          message: 'boom',
          correlationId: 'c-1',
        },
      }),
      expect.objectContaining({ type: 'LogRecord' }),
    );
  });

  it('drops log lines while the broker is unreachable', () => {
    amqp.connected = false;
    service.publishLog({ level: 50, msg: 'boom' });
    expect(amqp.publish).not.toHaveBeenCalled();
  });
});
