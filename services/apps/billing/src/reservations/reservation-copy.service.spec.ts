import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import type { PrismaService } from '../database/prisma.service';
import { ReservationCopyService } from './reservation-copy.service';

describe('ReservationCopyService', () => {
  let prisma: PrismaMock;
  let service: ReservationCopyService;

  beforeEach(() => {
    prisma = prismaMock();
    service = new ReservationCopyService(prisma as unknown as PrismaService);
  });

  it('records a reservation once (NFR-4)', async () => {
    await service.handleReservationCreated({
      reservationId: 'r-917',
      holderUserId: 'ana',
      total: '50.00',
      expiresAt: '2026-12-01T18:14:00.000Z',
    });
    const args = prisma.reservationCopy.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ reservationId: 'r-917' });
    expect(args.update).not.toHaveProperty('status');
    expect(args.create.total.toFixed(2)).toBe('50.00');
  });

  it.each(['handleReservationExpired', 'handleReservationCancelled'] as const)(
    '%s stops payments for it',
    async (handler) => {
      await service[handler]({ reservationId: 'r-917' });
      const args = prisma.reservationCopy.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ reservationId: 'r-917' });
      expect(args.update).toEqual({ status: 'ENDED' });
    },
  );

  it('keeps a reservation ended when the end arrives before its creation', async () => {
    await service.handleReservationCancelled({ reservationId: 'r-917' });
    await service.handleReservationCreated({
      reservationId: 'r-917',
      holderUserId: 'ana',
      total: '50.00',
      expiresAt: '2026-12-01T18:14:00.000Z',
    });
    const [ended, created] = prisma.reservationCopy.upsert.mock.calls.map(
      ([args]) => args,
    );
    expect({ ...ended.create, ...created.update }).toMatchObject({
      status: 'ENDED',
      holderUserId: 'ana',
    });
  });
});
