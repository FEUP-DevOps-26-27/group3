import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { ConsumeMessage } from 'amqplib';
import { InvalidMessageError } from '@app/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { EventCopyService } from '../events/event-copy.service';
import { EXPIRY_BATCH_SIZE, ReservationsService } from './reservations.service';

const GENERAL = '33333333-3333-4333-8333-333333333333';
const VIP = '44444444-4444-4444-8444-444444444444';
const RESERVATION_ID = '22222222-2222-4222-8222-222222222222';
const PAYMENT_ID = '55555555-5555-4555-8555-555555555555';

const ana = { userId: 'ana', roles: [] };

function reservation(overrides: Record<string, unknown> = {}) {
  return {
    reservationId: RESERVATION_ID,
    eventId: 'e-42',
    holderUserId: 'ana',
    status: 'HELD',
    expiresAt: new Date(Date.now() + 600_000),
    total: new Prisma.Decimal('50.00'),
    items: [
      {
        ticketTypeId: GENERAL,
        quantity: 2,
        unitPrice: new Prisma.Decimal('25.00'),
      },
    ],
    tickets: [],
    ...overrides,
  };
}

function delivery(correlationId?: string): ConsumeMessage {
  return {
    content: Buffer.from('{}'),
    fields: { routingKey: 'PaymentAuthorised', exchange: 'billing.events' },
    properties: {
      headers: correlationId ? { 'x-correlation-id': correlationId } : {},
    },
  } as unknown as ConsumeMessage;
}

describe('ReservationsService', () => {
  let prisma: PrismaMock;
  let events: { findOrFetch: jest.Mock };
  let service: ReservationsService;

  beforeEach(() => {
    prisma = prismaMock();
    events = { findOrFetch: jest.fn() };
    const config = {
      get: (_key: string, fallback: unknown) => fallback,
    } as unknown as ConfigService;
    service = new ReservationsService(
      prisma as unknown as PrismaService,
      events as unknown as EventCopyService,
      config,
    );
  });

  describe('createReservation', () => {
    const body = {
      eventId: 'e-42',
      items: [{ ticketTypeId: GENERAL, quantity: 2 }],
    };

    beforeEach(() => {
      events.findOrFetch.mockResolvedValue({
        eventId: 'e-42',
        salesStatus: 'OPEN',
      });
      prisma.ticketType.count.mockResolvedValue(1);
    });

    it('holds the tickets for 10 minutes at the current price (FR-3, FR-6, FR-7)', async () => {
      prisma.$executeRaw.mockResolvedValue(1);
      prisma.ticketType.findMany.mockResolvedValue([
        { ticketTypeId: GENERAL, price: new Prisma.Decimal('25.00') },
      ]);
      prisma.reservation.create.mockImplementation(({ data }) =>
        Promise.resolve(
          reservation({ total: data.total, expiresAt: data.expiresAt }),
        ),
      );

      const view = await service.createReservation(ana, body, 'corr-1');

      expect(view).toMatchObject({
        status: 'HELD',
        total: '50.00',
        currency: 'EUR',
      });
      const expiresIn = new Date(view.expiresAt).getTime() - Date.now();
      expect(expiresIn).toBeGreaterThan(590_000);
      expect(expiresIn).toBeLessThanOrEqual(600_000);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2); // event maximum, then the type
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: 'ReservationCreated',
          correlationId: 'corr-1',
          payload: expect.objectContaining({
            reservationId: RESERVATION_ID,
            holderUserId: 'ana',
            total: '50.00',
          }),
        }),
      });
    });

    it('refuses an unknown event with 422', async () => {
      events.findOrFetch.mockResolvedValue(null);
      await expect(service.createReservation(ana, body)).rejects.toMatchObject({
        problem: { type: '/problems/unknown-event', status: 422 },
      });
    });

    it.each(['NOT_OPEN', 'CANCELLED', 'COMPLETED'])(
      'refuses an event whose sales are %s (FR-2)',
      async (salesStatus) => {
        events.findOrFetch.mockResolvedValue({ eventId: 'e-42', salesStatus });
        await expect(
          service.createReservation(ana, body),
        ).rejects.toMatchObject({
          problem: { type: '/problems/sales-not-open' },
        });
      },
    );

    it('refuses a ticket type of another event', async () => {
      prisma.ticketType.count.mockResolvedValue(0);
      await expect(service.createReservation(ana, body)).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('holds nothing when a type has too few tickets (FR-4)', async () => {
      prisma.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
      await expect(service.createReservation(ana, body)).rejects.toMatchObject({
        problem: { type: '/problems/not-enough-tickets' },
      });
      expect(prisma.reservation.create).not.toHaveBeenCalled();
    });

    it("refuses when the event's maximum would be exceeded (FR-5)", async () => {
      prisma.$executeRaw.mockResolvedValueOnce(0);
      prisma.eventCopy.findUnique.mockResolvedValue({ salesStatus: 'OPEN' });
      await expect(service.createReservation(ana, body)).rejects.toMatchObject({
        problem: { type: '/problems/not-enough-tickets' },
      });
    });

    it('refuses when sales closed meanwhile', async () => {
      prisma.$executeRaw.mockResolvedValueOnce(0);
      prisma.eventCopy.findUnique.mockResolvedValue({
        salesStatus: 'CANCELLED',
      });
      await expect(service.createReservation(ana, body)).rejects.toMatchObject({
        problem: { type: '/problems/sales-not-open' },
      });
    });
  });

  describe('getReservation', () => {
    it('shows my reservation with its ticket ids', async () => {
      prisma.reservation.findUnique.mockResolvedValue(
        reservation({ status: 'CONFIRMED', tickets: [{ ticketId: 't-1' }] }),
      );
      await expect(
        service.getReservation(ana, RESERVATION_ID),
      ).resolves.toMatchObject({
        status: 'CONFIRMED',
        ticketIds: ['t-1'],
        items: [{ ticketTypeId: GENERAL, quantity: 2, unitPrice: '25.00' }],
      });
    });

    it("refuses another user's reservation", async () => {
      prisma.reservation.findUnique.mockResolvedValue(reservation());
      await expect(
        service.getReservation({ userId: 'bob', roles: [] }, RESERVATION_ID),
      ).rejects.toThrow(ForbiddenException);
    });

    it('answers 404 for an unknown reservation', async () => {
      await expect(service.getReservation(ana, 'r-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('cancelReservation', () => {
    it('cancels a held reservation and gives its tickets back', async () => {
      prisma.reservation.findUnique.mockResolvedValue(reservation());
      prisma.reservation.updateMany.mockResolvedValue({ count: 1 });

      await service.cancelReservation(ana, RESERVATION_ID);

      expect(prisma.ticketType.update).toHaveBeenCalledWith({
        where: { ticketTypeId: GENERAL },
        data: { held: { decrement: 2 } },
      });
      expect(prisma.eventCopy.update).toHaveBeenCalledWith({
        where: { eventId: 'e-42' },
        data: { taken: { decrement: 2 } },
      });
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: 'ReservationCancelled',
          payload: { reservationId: RESERVATION_ID },
        }),
      });
    });

    it('refuses a reservation that is no longer held', async () => {
      prisma.reservation.findUnique.mockResolvedValue(
        reservation({ status: 'CONFIRMED' }),
      );
      await expect(
        service.cancelReservation(ana, RESERVATION_ID),
      ).rejects.toMatchObject({
        problem: { type: '/problems/reservation-not-held' },
      });
    });

    it('refuses it when it stopped being held meanwhile', async () => {
      prisma.reservation.findUnique.mockResolvedValue(reservation());
      prisma.reservation.updateMany.mockResolvedValue({ count: 0 });
      prisma.reservation.findUniqueOrThrow.mockResolvedValue({
        status: 'EXPIRED',
      });
      await expect(
        service.cancelReservation(ana, RESERVATION_ID),
      ).rejects.toMatchObject({
        problem: {
          type: '/problems/reservation-not-held',
          detail: 'The reservation is EXPIRED',
        },
      });
      expect(prisma.ticketType.update).not.toHaveBeenCalled();
    });
  });

  describe('expireDue', () => {
    it('expires held reservations past their expiry (FR-6)', async () => {
      prisma.reservation.findMany.mockResolvedValue([
        reservation(),
        reservation({ reservationId: 'r-2' }),
      ]);
      prisma.reservation.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      await expect(service.expireDue()).resolves.toBe(false);

      expect(prisma.outboxMessage.create).toHaveBeenCalledTimes(1);
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'ReservationExpired' }),
      });
    });

    it('asks to run again after a full batch', async () => {
      prisma.reservation.findMany.mockResolvedValue(
        Array.from({ length: EXPIRY_BATCH_SIZE }, () => reservation()),
      );
      prisma.reservation.updateMany.mockResolvedValue({ count: 1 });
      await expect(service.expireDue()).resolves.toBe(true);
    });
  });

  describe('handlePaymentAuthorised', () => {
    const payload = {
      paymentId: PAYMENT_ID,
      reservationId: RESERVATION_ID,
      amount: '50.00',
    };

    it('issues the tickets of a held reservation (FR-10)', async () => {
      prisma.reservation.updateMany.mockResolvedValue({ count: 1 });
      prisma.reservation.findUnique.mockResolvedValue(
        reservation({ status: 'CONFIRMED' }),
      );

      await service.handlePaymentAuthorised(payload, delivery('corr-9'));

      expect(prisma.ticketType.update).toHaveBeenCalledWith({
        where: { ticketTypeId: GENERAL },
        data: { held: { decrement: 2 }, sold: { increment: 2 } },
      });
      const rows = prisma.ticket.createMany.mock.calls[0][0].data;
      expect(rows).toHaveLength(2);
      const message = prisma.outboxMessage.create.mock.calls[0][0].data;
      expect(message).toMatchObject({
        type: 'TicketsIssued',
        correlationId: 'corr-9',
      });
      expect(message.payload.tickets).toHaveLength(2);
      expect(message.payload.tickets[0]).toMatchObject({
        ticketTypeId: GENERAL,
        price: '25.00',
      });
    });

    it('does nothing for a reservation already confirmed (a redelivery)', async () => {
      prisma.reservation.updateMany.mockResolvedValue({ count: 0 });
      prisma.reservation.findUnique.mockResolvedValue(
        reservation({ status: 'CONFIRMED' }),
      );
      await service.handlePaymentAuthorised(payload);
      expect(prisma.outboxMessage.create).not.toHaveBeenCalled();
      expect(prisma.ticket.createMany).not.toHaveBeenCalled();
    });

    it.each(['EXPIRED', 'CANCELLED'])(
      'refuses to issue for a %s reservation',
      async (status) => {
        prisma.reservation.updateMany.mockResolvedValue({ count: 0 });
        prisma.reservation.findUnique.mockResolvedValue(
          reservation({ status }),
        );
        await service.handlePaymentAuthorised(payload);
        expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            type: 'IssueRefused',
            payload: { paymentId: PAYMENT_ID, reservationId: RESERVATION_ID },
          }),
        });
      },
    );

    it('refuses to issue for an unknown reservation', async () => {
      await service.handlePaymentAuthorised({
        ...payload,
        reservationId: 'nope',
      });
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'IssueRefused' }),
      });
    });

    it('dead-letters a message without a reservation id', async () => {
      await expect(
        service.handlePaymentAuthorised({ paymentId: PAYMENT_ID }),
      ).rejects.toThrow(InvalidMessageError);
    });
  });

  it('keeps several types in a fixed order', async () => {
    events.findOrFetch.mockResolvedValue({
      eventId: 'e-42',
      salesStatus: 'OPEN',
    });
    prisma.ticketType.count.mockResolvedValue(2);
    prisma.$executeRaw.mockResolvedValue(1);
    prisma.ticketType.findMany.mockResolvedValue([
      { ticketTypeId: GENERAL, price: new Prisma.Decimal('25.00') },
      { ticketTypeId: VIP, price: new Prisma.Decimal('60.00') },
    ]);
    prisma.reservation.create.mockImplementation(({ data }) =>
      Promise.resolve(reservation({ total: data.total, items: [] })),
    );
    const view = await service.createReservation(ana, {
      eventId: 'e-42',
      items: [
        { ticketTypeId: VIP, quantity: 1 },
        { ticketTypeId: GENERAL, quantity: 1 },
      ],
    });
    expect(view.total).toBe('85.00');
    const items = prisma.reservation.create.mock.calls[0][0].data.items.create;
    expect(items.map((i: { ticketTypeId: string }) => i.ticketTypeId)).toEqual([
      GENERAL,
      VIP,
    ]);
  });
});
