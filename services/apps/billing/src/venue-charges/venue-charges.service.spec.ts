import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { PaymentsService } from '../payments/payments.service';
import type { PaymentProvider } from '../provider/payment-provider';
import { dayOf, VenueChargesService, viewOf } from './venue-charges.service';

const CHARGE_ID = '66666666-6666-4666-8666-666666666666';
const pat = { userId: 'pat', roles: ['promoter'] };
const booking = {
  bookingId: 'b-1',
  eventId: 'e-42',
  promoterId: 'pat',
  venueId: 'p-1',
  venueManagerId: 'vm-1',
  firstDay: '2027-06-06',
  lastDay: '2027-06-08',
  amount: '2400.00',
};

function charge(overrides: Record<string, unknown> = {}) {
  return {
    chargeId: CHARGE_ID,
    bookingId: 'b-1',
    eventId: 'e-42',
    promoterId: 'pat',
    venueManagerId: 'vm-1',
    lastDay: dayOf('2027-06-08'),
    amount: new Prisma.Decimal('2400.00'),
    credit: new Prisma.Decimal('0'),
    replacesChargeId: null,
    status: 'PENDING',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

describe('VenueChargesService', () => {
  let prisma: PrismaMock;
  let provider: Record<keyof PaymentProvider, jest.Mock>;
  let payments: { replay: jest.Mock; saveFailed: jest.Mock; view: jest.Mock };
  let service: VenueChargesService;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    prisma = prismaMock();
    provider = {
      authorise: jest.fn(),
      capture: jest.fn(),
      release: jest.fn(),
      charge: jest
        .fn()
        .mockResolvedValue({ approved: true, reference: 'ref-9' }),
      refund: jest.fn(),
    };
    payments = {
      replay: jest.fn(),
      saveFailed: jest.fn(),
      view: jest.fn((p) => p),
    };
    service = new VenueChargesService(
      prisma as unknown as PrismaService,
      provider as unknown as PaymentProvider,
      payments as unknown as PaymentsService,
    );
    prisma.$queryRaw.mockResolvedValue([{ n: 7n }]);
  });

  it('shows the amount due as amount minus credit', () => {
    expect(
      viewOf(
        charge({
          amount: new Prisma.Decimal('2600'),
          credit: new Prisma.Decimal('2400'),
        }) as never,
      ),
    ).toMatchObject({ amountDue: '200.00', lastDay: '2027-06-08' });
    expect(
      viewOf(
        charge({
          amount: new Prisma.Decimal('1600'),
          credit: new Prisma.Decimal('2400'),
        }) as never,
      ),
    ).toMatchObject({ amountDue: '0.00' });
  });

  describe('handleBookingConfirmed', () => {
    it('creates one pending charge for the booking (FR-23)', async () => {
      prisma.venueCharge.create.mockImplementation(({ data }) =>
        Promise.resolve(charge(data)),
      );
      await service.handleBookingConfirmed(booking);
      expect(prisma.$executeRaw).toHaveBeenCalled(); // booking lock
      expect(prisma.venueCharge.create.mock.calls[0][0].data).toMatchObject({
        bookingId: 'b-1',
        status: 'PENDING',
        lastDay: new Date('2027-06-08T00:00:00.000Z'),
      });
      const types = prisma.outboxMessage.create.mock.calls.map(
        (c) => c[0].data.type,
      );
      expect(types).toEqual(['VenueChargeCreated']);
    });

    it('creates nothing for a redelivery, or a booking cancelled before', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge());
      await service.handleBookingConfirmed(booking);
      prisma.venueCharge.findUnique.mockResolvedValue(null);
      prisma.cancelledBooking.findUnique.mockResolvedValue({
        bookingId: 'b-1',
      });
      await service.handleBookingConfirmed(booking);
      expect(prisma.venueCharge.create).not.toHaveBeenCalled();
    });

    it('carries a paid charge over as credit on a rebooking (FR-28)', async () => {
      prisma.venueCharge.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(charge({ status: 'PAID' }));
      prisma.venueCharge.updateMany.mockResolvedValue({ count: 1 });
      prisma.payment.findMany.mockResolvedValue([
        { amount: new Prisma.Decimal('2400.00') },
      ]);
      prisma.venueCharge.create.mockImplementation(({ data }) =>
        Promise.resolve(charge(data)),
      );

      await service.handleBookingConfirmed({
        ...booking,
        bookingId: 'b-2',
        amount: '2600.00',
        replacesBookingId: 'b-1',
      });

      expect(prisma.venueCharge.updateMany).toHaveBeenCalledWith({
        where: { chargeId: CHARGE_ID, status: 'PAID' },
        data: { status: 'REPLACED' },
      });
      const data = prisma.venueCharge.create.mock.calls[0][0].data;
      expect(data.credit.toFixed(2)).toBe('2400.00');
      expect(data.status).toBe('PENDING');
      expect(
        prisma.outboxMessage.create.mock.calls[0][0].data.payload.amountDue,
      ).toBe('200.00');
    });

    it('marks a cheaper rebooking paid at once', async () => {
      prisma.venueCharge.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(charge({ status: 'PAID' }));
      prisma.venueCharge.updateMany.mockResolvedValue({ count: 1 });
      prisma.payment.findMany.mockResolvedValue([
        { amount: new Prisma.Decimal('2400.00') },
      ]);
      prisma.venueCharge.create.mockImplementation(({ data }) =>
        Promise.resolve(charge(data)),
      );

      await service.handleBookingConfirmed({
        ...booking,
        bookingId: 'b-2',
        amount: '1600.00',
        replacesBookingId: 'b-1',
      });

      expect(prisma.venueCharge.create.mock.calls[0][0].data.status).toBe(
        'PAID',
      );
      const types = prisma.outboxMessage.create.mock.calls.map(
        (c) => c[0].data.type,
      );
      expect(types).toEqual(['VenueChargeCreated', 'VenueChargePaid']);
    });

    it('cancels an unpaid replaced charge, and the new one is due in full', async () => {
      prisma.venueCharge.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(charge());
      prisma.venueCharge.create.mockImplementation(({ data }) =>
        Promise.resolve(charge(data)),
      );
      await service.handleBookingConfirmed({
        ...booking,
        bookingId: 'b-2',
        replacesBookingId: 'b-1',
      });
      expect(prisma.venueCharge.updateMany).toHaveBeenCalledWith({
        where: { chargeId: CHARGE_ID, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      expect(
        prisma.venueCharge.create.mock.calls[0][0].data.credit.toFixed(2),
      ).toBe('0.00');
    });
  });

  describe('handleBookingCancelled', () => {
    it('cancels a pending charge only (FR-25, FR-26)', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge());
      await service.handleBookingCancelled({ bookingId: 'b-1' });
      expect(prisma.venueCharge.updateMany).toHaveBeenCalledWith({
        where: { bookingId: 'b-1', status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });

    it('remembers a cancellation that arrives first', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(null);
      await service.handleBookingCancelled({ bookingId: 'b-1' });
      expect(prisma.cancelledBooking.upsert).toHaveBeenCalled();
    });
  });

  describe('payVenueCharge', () => {
    const body = {
      paymentToken: 'tok_ok',
      billingDetails: { name: 'Promo Lda', address: 'Av. 1' },
    };

    it('charges the amount due, invoices it and tells Events (FR-24)', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(
        charge({ credit: new Prisma.Decimal('400.00') }),
      );
      prisma.venueCharge.updateMany.mockResolvedValue({ count: 1 });
      prisma.payment.create.mockImplementation(({ data }) =>
        Promise.resolve({ paymentId: 'p-1', ...data }),
      );
      prisma.invoice.create.mockResolvedValue({ invoiceId: 'i-1' });

      await service.payVenueCharge(pat, CHARGE_ID, 'k-1', body, 'corr-1');

      expect(provider.charge).toHaveBeenCalledWith('tok_ok', '2000.00', 'k-1');
      expect(prisma.payment.create.mock.calls[0][0].data).toMatchObject({
        status: 'CAPTURED',
        purpose: 'VENUE_RENTAL',
      });
      expect(prisma.outboxMessage.create.mock.calls[0][0].data).toMatchObject({
        type: 'VenueChargePaid',
        payload: {
          chargeId: CHARGE_ID,
          bookingId: 'b-1',
          eventId: 'e-42',
          promoterId: 'pat',
        },
      });
    });

    it.each([
      ['PAID', '/problems/charge-already-paid'],
      ['REPLACED', '/problems/charge-already-paid'],
      ['CANCELLED', '/problems/charge-cancelled'],
      ['EXPIRED', '/problems/charge-expired'],
    ])('refuses a %s charge', async (status, type) => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge({ status }));
      await expect(
        service.payVenueCharge(pat, CHARGE_ID, 'k-1', body),
      ).rejects.toMatchObject({ problem: { type } });
      expect(provider.charge).not.toHaveBeenCalled();
    });

    it("refuses another promoter's charge, and an unknown one", async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge());
      await expect(
        service.payVenueCharge(
          { userId: 'bob', roles: ['promoter'] },
          CHARGE_ID,
          'k',
          body,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.payVenueCharge(pat, 'nope', 'k', body),
      ).rejects.toThrow(NotFoundException);
    });

    it('records a decline', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge());
      provider.charge.mockResolvedValue({
        approved: false,
        reason: 'Card declined',
      });
      await expect(
        service.payVenueCharge(pat, CHARGE_ID, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { status: 402 },
      });
      expect(payments.saveFailed).toHaveBeenCalled();
    });

    it('gives the money back when the charge was paid meanwhile', async () => {
      prisma.venueCharge.findUnique.mockResolvedValue(charge());
      prisma.venueCharge.updateMany.mockResolvedValue({ count: 0 });
      prisma.venueCharge.findUniqueOrThrow.mockResolvedValue(
        charge({ status: 'PAID' }),
      );
      await expect(
        service.payVenueCharge(pat, CHARGE_ID, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/charge-already-paid' },
      });
      expect(provider.refund).toHaveBeenCalledWith(
        'ref-9',
        '2400.00',
        'undo-k-1',
      );
    });

    it('returns the first result for the same key', async () => {
      payments.replay.mockResolvedValue({ paymentId: 'p-1' });
      await expect(
        service.payVenueCharge(pat, CHARGE_ID, 'k-1', body),
      ).resolves.toEqual({ paymentId: 'p-1' });
    });
  });

  it('expires unpaid charges after their last day (FR-27)', async () => {
    prisma.venueCharge.updateMany.mockResolvedValue({ count: 2 });
    await expect(
      service.expireDue(new Date('2027-06-09T08:00:00Z')),
    ).resolves.toBe(2);
    expect(prisma.venueCharge.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'PENDING',
        lastDay: { lt: new Date('2027-06-09T00:00:00.000Z') },
      },
      data: { status: 'EXPIRED' },
    });
  });

  it("lists a promoter's own charges", async () => {
    prisma.venueCharge.findMany.mockResolvedValue([charge()]);
    prisma.venueCharge.count.mockResolvedValue(1);
    await expect(
      service.getVenueCharges(pat, { page: 1, pageSize: 20 }),
    ).resolves.toMatchObject({
      total: 1,
      items: [{ chargeId: CHARGE_ID, amountDue: '2400.00' }],
    });
    expect(prisma.venueCharge.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { promoterId: pat.userId } }),
    );
  });

  it('lists every charge for an admin', async () => {
    prisma.venueCharge.findMany.mockResolvedValue([charge()]);
    prisma.venueCharge.count.mockResolvedValue(1);
    await service.getVenueCharges(
      { userId: 'admin-1', roles: ['client', 'admin'] },
      { page: 1, pageSize: 20 },
    );
    expect(prisma.venueCharge.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });
});
