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
      { eventId: 'e-1' },
    );
    expect(amqp.publish).toHaveBeenCalledWith(
      'billing.events',
      'PaymentCaptured',
      expect.objectContaining({
        eventId: 'e-1',
        type: 'PaymentCaptured',
        version: 1,
        source: 'billing',
        data: { paymentId: 'p-1' },
      }),
      expect.objectContaining({ persistent: true, messageId: 'e-1' }),
    );
  });

  it('sends log lines to system.logs by service and level', () => {
    service.publishLog({ level: 50, time: 0, msg: 'boom' });
    expect(amqp.publish).toHaveBeenCalledWith(
      'system.logs',
      'g3.billing.error',
      expect.objectContaining({
        type: 'LogEntry',
        data: expect.objectContaining({ msg: 'boom' }),
      }),
      expect.anything(),
    );
  });

  it('drops log lines while the broker is unreachable', () => {
    amqp.connected = false;
    service.publishLog({ level: 50, msg: 'boom' });
    expect(amqp.publish).not.toHaveBeenCalled();
  });
});
