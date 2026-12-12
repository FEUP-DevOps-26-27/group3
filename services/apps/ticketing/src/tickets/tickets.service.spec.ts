import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { canReturn, TicketsService } from './tickets.service';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T12:00:00Z');
const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const RESERVATION_ID = '22222222-2222-4222-8222-222222222222';
const TYPE_ID = '33333333-3333-4333-8333-333333333333';

function ticket(
  overrides: Record<string, unknown> = {},
  event: Record<string, unknown> = {},
) {
  return {
    ticketId: TICKET_ID,
    reservationId: RESERVATION_ID,
    ticketTypeId: TYPE_ID,
    eventId: 'e-42',
    holderUserId: 'ana',
    price: new Prisma.Decimal('25.00'),
    status: 'VALID',
    createdAt: NOW,
    ticketType: { name: 'General' },
    event: {
      eventId: 'e-42',
      title: 'Concert',
      startDateTime: new Date(Date.now() + 4 * DAY),
      endDateTime: new Date(Date.now() + 4 * DAY + 3600e3),
      rescheduledAt: null,
      placeId: 'p-1',
      placeName: 'Coliseu',
      placeAddress: 'Rua de Passos Manuel 137, 4000-385 Porto',
      city: 'Porto',
      ...event,
    },
    ...overrides,
  };
}

describe('canReturn', () => {
  const start = (ms: number) => new Date(NOW.getTime() + ms);

  it('allows a return more than 48 hours before the start (FR-16)', () => {
    expect(
      canReturn({ startDateTime: start(4 * DAY), rescheduledAt: null }, NOW),
    ).toBe(true);
  });

  it('refuses it less than 48 hours before', () => {
    expect(
      canReturn({ startDateTime: start(DAY), rescheduledAt: null }, NOW),
    ).toBe(false);
  });

  it('allows it within 14 days of a postponement, even close to the start (FR-19)', () => {
    expect(
      canReturn(
        {
          startDateTime: start(DAY),
          rescheduledAt: new Date(NOW.getTime() - 3 * DAY),
        },
        NOW,
      ),
    ).toBe(true);
  });

  it('applies the 48-hour rule again after the 14 days', () => {
    expect(
      canReturn(
        {
          startDateTime: start(DAY),
          rescheduledAt: new Date(NOW.getTime() - 15 * DAY),
        },
        NOW,
      ),
    ).toBe(false);
  });
});

describe('TicketsService', () => {
  let prisma: PrismaMock;
  let service: TicketsService;
  const ana = { userId: 'ana', roles: [] };

  beforeEach(() => {
    prisma = prismaMock();
    service = new TicketsService(prisma as unknown as PrismaService);
  });

  describe('getTicket', () => {
    it('shows the event and venue (FR-14)', async () => {
      prisma.ticket.findUnique.mockResolvedValue(ticket());
      await expect(service.getTicket(ana, TICKET_ID)).resolves.toMatchObject({
        ticketId: TICKET_ID,
        status: 'VALID',
        price: '25.00',
        venue: { name: 'Coliseu', city: 'Porto' },
        ticketType: { name: 'General' },
      });
    });

    it("refuses another user's ticket (FR-15)", async () => {
      prisma.ticket.findUnique.mockResolvedValue(ticket());
      await expect(
        service.getTicket({ userId: 'bob', roles: [] }, TICKET_ID),
      ).rejects.toThrow(ForbiddenException);
    });

    it('answers 404 for an unknown or malformed id', async () => {
      prisma.ticket.findUnique.mockResolvedValue(null);
      await expect(service.getTicket(ana, TICKET_ID)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.getTicket(ana, 'not-a-uuid')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('lists my tickets with filters and a page', async () => {
    prisma.ticket.findMany.mockResolvedValue([ticket()]);
    prisma.ticket.count.mockResolvedValue(11);
    const page = await service.getMyTickets(ana, {
      page: 2,
      pageSize: 10,
      status: 'VALID',
    });
    expect(page).toMatchObject({ page: 2, pageSize: 10, total: 11 });
    expect(page.items).toHaveLength(1);
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { holderUserId: 'ana', status: 'VALID' },
        skip: 10,
        take: 10,
      }),
    );
  });

  describe('returnTicket', () => {
    it('returns the ticket, puts it back on sale and asks for a refund', async () => {
      prisma.ticket.findUnique.mockResolvedValue(ticket());
      prisma.ticket.updateMany.mockResolvedValue({ count: 1 });

      const view = await service.returnTicket(ana, TICKET_ID, 'corr-1');

      expect(view.status).toBe('RETURNED');
      expect(prisma.$queryRaw).toHaveBeenCalled(); // locks the event
      expect(prisma.ticketType.update).toHaveBeenCalledWith({
        where: { ticketTypeId: TYPE_ID },
        data: { returned: { increment: 1 } },
      });
      expect(prisma.eventCopy.update).toHaveBeenCalledWith({
        where: { eventId: 'e-42' },
        data: { taken: { decrement: 1 } },
      });
      expect(prisma.outboxMessage.create).toHaveBeenCalledWith({
        data: {
          type: 'TicketsCancelled',
          correlationId: 'corr-1',
          payload: {
            eventId: 'e-42',
            holderUserId: 'ana',
            reason: 'RETURNED',
            tickets: [
              {
                ticketId: TICKET_ID,
                reservationId: RESERVATION_ID,
                price: '25.00',
              },
            ],
          },
        },
      });
    });

    it('refuses a ticket that is not valid', async () => {
      prisma.ticket.findUnique.mockResolvedValue(
        ticket({ status: 'RETURNED' }),
      );
      await expect(service.returnTicket(ana, TICKET_ID)).rejects.toMatchObject({
        problem: { type: '/problems/ticket-not-valid' },
      });
    });

    it('refuses a return less than 48 hours before the event', async () => {
      prisma.ticket.findUnique.mockResolvedValue(
        ticket({}, { startDateTime: new Date(Date.now() + 3600e3) }),
      );
      await expect(service.returnTicket(ana, TICKET_ID)).rejects.toMatchObject({
        problem: { type: '/problems/refund-window-closed' },
      });
    });

    it('refuses a ticket returned at the same moment by another request', async () => {
      prisma.ticket.findUnique.mockResolvedValue(
        ticket({}, { startDateTime: new Date(Date.now() + 5 * DAY) }),
      );
      prisma.ticket.updateMany.mockResolvedValue({ count: 0 });
      prisma.ticket.findUniqueOrThrow.mockResolvedValue({ status: 'RETURNED' });
      await expect(service.returnTicket(ana, TICKET_ID)).rejects.toMatchObject({
        problem: { type: '/problems/ticket-not-valid' },
      });
      expect(prisma.outboxMessage.create).not.toHaveBeenCalled();
    });
  });
});
