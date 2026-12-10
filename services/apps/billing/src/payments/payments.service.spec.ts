import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { PaymentProvider } from '../provider/payment-provider';
import {
  isUniqueViolation,
  NotYetError,
  PaymentsService,
} from './payments.service';

const PAYMENT_ID = '55555555-5555-4555-8555-555555555555';
const ana = { userId: 'ana', roles: [] };
const body = {
  reservationId: 'r-917',
  paymentToken: 'tok_ok',
  billingDetails: { name: 'Ana Sousa', address: 'Rua das Flores 10, Porto' },
};

function payment(overrides: Record<string, unknown> = {}) {
  return {
    paymentId: PAYMENT_ID,
    purpose: 'TICKETS',
    reservationId: 'r-917',
    chargeId: null,
    userId: 'ana',
    amount: new Prisma.Decimal('50.00'),
    status: 'AUTHORISED',
    idempotencyKey: 'k-1',
    providerReference: 'ref-1',
    billingDetails: body.billingDetails,
    createdAt: new Date('2026-12-01T18:05:00Z'),
    refunds: [],
    invoice: null,
    ...overrides,
  };
}

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7',
  });

describe('PaymentsService', () => {
  let prisma: PrismaMock;
  let provider: Record<keyof PaymentProvider, jest.Mock>;
  let service: PaymentsService;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    prisma = prismaMock();
    provider = {
      authorise: jest
        .fn()
        .mockResolvedValue({ approved: true, reference: 'ref-1' }),
      capture: jest.fn(),
      release: jest.fn(),
      charge: jest.fn(),
      refund: jest.fn().mockResolvedValue('re-1'),
    };
    service = new PaymentsService(
      prisma as unknown as PrismaService,
      provider as unknown as PaymentProvider,
    );
    prisma.payment.findUnique.mockResolvedValue(null);
    prisma.reservationCopy.findUnique.mockResolvedValue({
      reservationId: 'r-917',
      holderUserId: 'ana',
      total: new Prisma.Decimal('50.00'),
      expiresAt: new Date(Date.now() + 60_000),
      status: 'HELD',
    });
    prisma.payment.count.mockResolvedValue(0);
  });

  it('recognises a unique violation', () => {
    expect(isUniqueViolation(uniqueViolation())).toBe(true);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
  });

  describe('authorisePayment', () => {
    it('authorises the total and tells Ticketing (FR-8, FR-9)', async () => {
      prisma.payment.create.mockResolvedValue(payment());
      const view = await service.authorisePayment(ana, 'k-1', body, 'corr-1');
      expect(view).toMatchObject({
        status: 'AUTHORISED',
        amount: '50.00',
        amountRefunded: '0.00',
      });
      expect(provider.authorise).toHaveBeenCalledWith('tok_ok', '50.00', 'k-1');
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: {
          type: 'PaymentAuthorised',
          correlationId: 'corr-1',
          payload: {
            paymentId: PAYMENT_ID,
            reservationId: 'r-917',
            amount: '50.00',
          },
        },
      });
    });

    it('returns the first result for the same idempotency key (FR-11)', async () => {
      prisma.payment.findUnique.mockResolvedValue(payment());
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).resolves.toMatchObject({ paymentId: PAYMENT_ID });
      expect(provider.authorise).not.toHaveBeenCalled();
    });

    it('answers the same decline for the same key', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        payment({ status: 'FAILED' }),
      );
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/payment-declined' },
      });
    });

    it("refuses another user's key", async () => {
      prisma.payment.findUnique.mockResolvedValue(payment({ userId: 'bob' }));
      await expect(service.authorisePayment(ana, 'k-1', body)).rejects.toThrow(
        ConflictException,
      );
    });

    it('refuses an unknown reservation with 422', async () => {
      prisma.reservationCopy.findUnique.mockResolvedValue(null);
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/unknown-reservation', status: 422 },
      });
    });

    it("refuses another user's reservation", async () => {
      await expect(
        service.authorisePayment({ userId: 'bob', roles: [] }, 'k-1', body),
      ).rejects.toThrow(ForbiddenException);
    });

    it('refuses a reservation that ended', async () => {
      prisma.reservationCopy.findUnique.mockResolvedValue({
        holderUserId: 'ana',
        status: 'ENDED',
        expiresAt: new Date(Date.now() + 60_000),
      });
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/reservation-not-held' },
      });
    });

    it('refuses a second payment for the reservation (FR-12)', async () => {
      prisma.payment.count.mockResolvedValue(1);
      await expect(
        service.authorisePayment(ana, 'k-2', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/reservation-already-paid' },
      });
    });

    it('records a decline and answers 402', async () => {
      provider.authorise.mockResolvedValue({
        approved: false,
        reason: 'Card declined',
      });
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/payment-declined', status: 402 },
      });
      expect(prisma.payment.create.mock.calls[0][0].data.status).toBe('FAILED');
    });

    it('releases the authorisation when a parallel payment won', async () => {
      prisma.payment.create.mockRejectedValue(uniqueViolation());
      await expect(
        service.authorisePayment(ana, 'k-1', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/reservation-already-paid' },
      });
      expect(provider.release).toHaveBeenCalledWith('ref-1');
    });
  });

  describe('getPayment', () => {
    it('shows the amount refunded and the invoice', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        payment({
          status: 'CAPTURED',
          refunds: [{ amount: new Prisma.Decimal('25.00') }],
          invoice: { invoiceId: 'i-1' },
        }),
      );
      await expect(service.getPayment(ana, PAYMENT_ID)).resolves.toMatchObject({
        amountRefunded: '25.00',
        invoiceId: 'i-1',
      });
    });

    it('answers 404 and 403', async () => {
      await expect(service.getPayment(ana, 'nope')).rejects.toThrow(
        NotFoundException,
      );
      prisma.payment.findUnique.mockResolvedValue(payment({ userId: 'bob' }));
      await expect(service.getPayment(ana, PAYMENT_ID)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('capturePayment', () => {
    it('captures, invoices and announces it (FR-9, FR-13)', async () => {
      prisma.payment.findFirst.mockResolvedValue(payment());
      prisma.payment.updateMany.mockResolvedValue({ count: 1 });
      prisma.$queryRaw.mockResolvedValue([{ n: 42n }]);

      await service.capturePayment({
        reservationId: 'r-917',
        eventId: 'e',
        holderUserId: 'ana',
        tickets: [],
      });

      expect(provider.capture).toHaveBeenCalledWith('ref-1', '50.00');
      expect(prisma.invoice.create.mock.calls[0][0].data).toMatchObject({
        type: 'INVOICE',
        purpose: 'TICKETS',
        paymentId: PAYMENT_ID,
        number: expect.stringMatching(/^INV-\d{4}-000042$/),
      });
      expect(prisma.outboxMessage.create.mock.calls[0][0].data.type).toBe(
        'PaymentCaptured',
      );
    });

    it('does nothing when already captured', async () => {
      prisma.payment.findFirst.mockResolvedValue(null);
      await service.capturePayment({ reservationId: 'r-917' });
      expect(provider.capture).not.toHaveBeenCalled();
    });

    it('lets the message be retried when the provider fails', async () => {
      prisma.payment.findFirst.mockResolvedValue(payment());
      provider.capture.mockRejectedValue(new Error('provider down'));
      await expect(
        service.capturePayment({ reservationId: 'r-917' }),
      ).rejects.toThrow('provider down');
    });
  });

  describe('releaseAuthorisation', () => {
    it('releases an authorised payment (FR-10)', async () => {
      prisma.payment.findUnique.mockResolvedValue(payment());
      prisma.payment.updateMany.mockResolvedValue({ count: 1 });
      await service.releaseAuthorisation({
        paymentId: PAYMENT_ID,
        reservationId: 'r-917',
      });
      expect(provider.release).toHaveBeenCalledWith('ref-1');
      expect(prisma.outboxMessage.create.mock.calls[0][0].data.type).toBe(
        'AuthorisationReleased',
      );
    });

    it('does nothing for a payment already released', async () => {
      prisma.payment.findUnique.mockResolvedValue(
        payment({ status: 'RELEASED' }),
      );
      await service.releaseAuthorisation({ paymentId: PAYMENT_ID });
      expect(provider.release).not.toHaveBeenCalled();
    });
  });

  describe('refundTickets', () => {
    const message = {
      eventId: 'e-42',
      holderUserId: 'ana',
      reason: 'RETURNED',
      tickets: [{ ticketId: 't-1', reservationId: 'r-917', price: '25.00' }],
    };
    const invoice = {
      invoiceId: 'i-1',
      purpose: 'TICKETS',
      userId: 'ana',
      billingDetails: body.billingDetails,
    };

    it('refunds the ticket and issues a credit note (FR-17, FR-18)', async () => {
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.payment.findFirst.mockResolvedValue(
        payment({ status: 'CAPTURED', invoice }),
      );
      prisma.refund.create.mockResolvedValue({
        refundId: 're-1',
        amount: new Prisma.Decimal('25.00'),
      });
      prisma.$queryRaw.mockResolvedValue([{ n: 43n }]);

      await service.refundTickets(message);

      expect(provider.refund).toHaveBeenCalledWith(
        'ref-1',
        '25.00',
        'refund-t-1',
      );
      expect(prisma.invoice.create.mock.calls[0][0].data).toMatchObject({
        type: 'CREDIT_NOTE',
        relatesToId: 'i-1',
        refundId: 're-1',
      });
      expect(prisma.outboxMessage.create.mock.calls[0][0].data).toMatchObject({
        type: 'RefundCompleted',
        payload: { ticketId: 't-1', amount: '25.00' },
      });
    });

    it('refunds a ticket once (NFR-4)', async () => {
      prisma.refund.findUnique.mockResolvedValue({ refundId: 're-1' });
      await service.refundTickets(message);
      expect(provider.refund).not.toHaveBeenCalled();
    });

    it('retries while the payment is not captured yet', async () => {
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.payment.findFirst.mockResolvedValue(payment());
      await expect(service.refundTickets(message)).rejects.toThrow(NotYetError);
    });

    it('never refunds more than was paid', async () => {
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.payment.findFirst.mockResolvedValue(
        payment({
          status: 'CAPTURED',
          invoice,
          refunds: [{ amount: new Prisma.Decimal('40.00') }],
        }),
      );
      await service.refundTickets(message);
      expect(provider.refund).not.toHaveBeenCalled();
    });

    it('skips a ticket without a payment', async () => {
      prisma.refund.findUnique.mockResolvedValue(null);
      prisma.payment.findFirst.mockResolvedValue(null);
      await service.refundTickets(message);
      expect(provider.refund).not.toHaveBeenCalled();
    });
  });
});
