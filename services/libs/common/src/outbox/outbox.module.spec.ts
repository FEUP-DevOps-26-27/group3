import { MessagingService } from '../messaging/messaging.service';
import {
  OUTBOX_BATCH_SIZE,
  OutboxRelay,
  type OutboxDatabase,
} from './outbox.module';

describe('OutboxRelay', () => {
  const tx = { $queryRawUnsafe: jest.fn(), $executeRawUnsafe: jest.fn() };
  const db: OutboxDatabase = { $transaction: (fn) => fn(tx) };
  const messaging = { isConnected: jest.fn(), publish: jest.fn() };
  const relay = new OutboxRelay(db, messaging as unknown as MessagingService);

  beforeEach(() => jest.resetAllMocks());

  it('publishes the waiting messages in order, then marks them published', async () => {
    messaging.isConnected.mockReturnValue(true);
    tx.$queryRawUnsafe.mockResolvedValue([
      {
        id: 'm-1',
        type: 'TicketsIssued',
        payload: { a: 1 },
        correlation_id: 'c-1',
      },
      {
        id: 'm-2',
        type: 'IssueRefused',
        payload: { b: 2 },
        correlation_id: null,
      },
    ]);

    await expect(relay.flush()).resolves.toBe(2);

    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('SKIP LOCKED'),
      OUTBOX_BATCH_SIZE,
    );
    expect(messaging.publish.mock.calls).toEqual([
      ['TicketsIssued', { a: 1 }, { messageId: 'm-1', correlationId: 'c-1' }],
      [
        'IssueRefused',
        { b: 2 },
        { messageId: 'm-2', correlationId: undefined },
      ],
    ]);
    expect(tx.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('published_at'),
      ['m-1', 'm-2'],
    );
  });

  it('marks nothing when the outbox is empty', async () => {
    messaging.isConnected.mockReturnValue(true);
    tx.$queryRawUnsafe.mockResolvedValue([]);
    await expect(relay.flush()).resolves.toBe(0);
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('waits while the broker is unreachable', async () => {
    messaging.isConnected.mockReturnValue(false);
    await expect(relay.flush()).resolves.toBe(0);
    expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it('starts and stops with the application', async () => {
    messaging.isConnected.mockReturnValue(false);
    relay.onApplicationBootstrap();
    await relay.beforeApplicationShutdown();
  });
});
