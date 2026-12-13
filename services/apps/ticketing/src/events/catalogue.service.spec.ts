import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { availableOf, CatalogueService, takenOf } from './catalogue.service';
import type { EventCopyService } from './event-copy.service';

const GENERAL = '33333333-3333-4333-8333-333333333333';

function type(overrides: Record<string, unknown> = {}) {
  return {
    ticketTypeId: GENERAL,
    eventId: 'e-42',
    name: 'General',
    price: new Prisma.Decimal('25.00'),
    quantity: 1000,
    sold: 0,
    returned: 0,
    held: 0,
    ...overrides,
  };
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    eventId: 'e-42',
    promoterId: 'pat',
    title: 'Concert',
    startDateTime: new Date('2027-01-01T21:00:00Z'),
    maxTickets: 1200,
    taken: 0,
    salesStatus: 'OPEN',
    ticketTypes: [],
    ...overrides,
  };
}

const pat = { userId: 'pat', roles: ['promoter'] };

describe('counters', () => {
  it('available = quantity - (sold - returned) - held (FR-1)', () => {
    expect(
      availableOf({ quantity: 1000, sold: 688, returned: 0, held: 2 }),
    ).toBe(310);
  });
  it('taken = sold - returned + held (FR-31)', () => {
    expect(takenOf({ sold: 800, returned: 50, held: 20 })).toBe(770);
  });
});

describe('CatalogueService', () => {
  let prisma: PrismaMock;
  let events: { findOrFetch: jest.Mock };
  let service: CatalogueService;

  beforeEach(() => {
    prisma = prismaMock();
    events = { findOrFetch: jest.fn() };
    service = new CatalogueService(
      prisma as unknown as PrismaService,
      events as unknown as EventCopyService,
    );
  });

  it('shows availability per type', async () => {
    prisma.eventCopy.findUnique.mockResolvedValue(
      event({ ticketTypes: [type({ sold: 688, held: 2 })] }),
    );
    await expect(service.getAvailability('e-42')).resolves.toMatchObject({
      salesStatus: 'OPEN',
      ticketTypes: [{ name: 'General', price: '25.00', available: 310 }],
    });
  });

  it('answers 404 for availability of an unknown event', async () => {
    prisma.eventCopy.findUnique.mockResolvedValue(null);
    await expect(service.getAvailability('e-0')).rejects.toThrow(
      NotFoundException,
    );
  });

  describe('getEventSales', () => {
    beforeEach(() => {
      prisma.eventCopy.findUnique.mockResolvedValue(
        event({
          taken: 770,
          ticketTypes: [type({ sold: 800, returned: 50, held: 20 })],
        }),
      );
    });

    it('shows the promoter their sales (FR-22)', async () => {
      await expect(service.getEventSales(pat, 'e-42')).resolves.toMatchObject({
        taken: 770,
        ticketTypes: [{ sold: 800, returned: 50, held: 20, available: 230 }],
      });
    });

    it('refuses another promoter', async () => {
      await expect(
        service.getEventSales({ userId: 'bob', roles: ['promoter'] }, 'e-42'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('refuses a user without the promoter role', async () => {
      await expect(
        service.getEventSales({ userId: 'pat', roles: [] }, 'e-42'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('shows the Events service the tickets taken (Group 2)', async () => {
      await expect(
        service.getEventSales(
          { userId: '', roles: [], service: 'events' },
          'e-42',
        ),
      ).resolves.toMatchObject({ taken: 770 });
    });
  });

  describe('setTicketTypes', () => {
    const body = {
      ticketTypes: [
        { name: 'General', price: '25.00', quantity: 1000 },
        { name: 'VIP', price: '60.00', quantity: 200 },
      ],
    };

    beforeEach(() => {
      events.findOrFetch.mockResolvedValue(event());
      prisma.$queryRaw.mockResolvedValue([
        { eventId: 'e-42', maxTickets: 1200, salesStatus: 'NOT_OPEN' },
      ]);
      prisma.ticketType.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([type(), type({ name: 'VIP' })]);
      prisma.eventCopy.update.mockImplementation(({ data }) =>
        Promise.resolve(event(data)),
      );
    });

    it('saves the types and opens sales (FR-29)', async () => {
      const sales = await service.setTicketTypes(pat, 'e-42', body);
      expect(prisma.ticketType.create).toHaveBeenCalledTimes(2);
      expect(sales.salesStatus).toBe('OPEN');
      expect(sales.ticketTypes).toHaveLength(2);
    });

    it('refuses types above the maximum', async () => {
      await expect(
        service.setTicketTypes(pat, 'e-42', {
          ticketTypes: [{ name: 'General', price: '25.00', quantity: 1300 }],
        }),
      ).rejects.toMatchObject({
        problem: { type: '/problems/over-max-tickets' },
      });
    });

    it('refuses a cancelled event', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { eventId: 'e-42', maxTickets: 1200, salesStatus: 'CANCELLED' },
      ]);
      await expect(
        service.setTicketTypes(pat, 'e-42', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/sales-not-open' },
      });
    });

    it('refuses another promoter with 403', async () => {
      await expect(
        service.setTicketTypes(
          { userId: 'bob', roles: ['promoter'] },
          'e-42',
          body,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('answers 404 for an unknown event', async () => {
      events.findOrFetch.mockResolvedValue(null);
      await expect(service.setTicketTypes(pat, 'e-0', body)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refuses to change the price of a type with tickets sold (FR-30)', async () => {
      prisma.ticketType.findMany
        .mockReset()
        .mockResolvedValue([type({ sold: 10 })]);
      prisma.$executeRaw.mockResolvedValue(0);
      await expect(
        service.setTicketTypes(pat, 'e-42', {
          ticketTypes: [{ name: 'General', price: '30.00', quantity: 1000 }],
        }),
      ).rejects.toMatchObject({
        problem: { type: '/problems/ticket-type-in-use' },
      });
    });

    it('refuses to remove a type with tickets sold', async () => {
      prisma.ticketType.findMany
        .mockReset()
        .mockResolvedValue([type({ name: 'Old', sold: 1 })]);
      await expect(
        service.setTicketTypes(pat, 'e-42', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/ticket-type-in-use' },
      });
    });

    it('refuses to remove a type reserved before', async () => {
      prisma.ticketType.findMany
        .mockReset()
        .mockResolvedValue([type({ name: 'Old' })]);
      prisma.reservationItem.count.mockResolvedValue(3);
      await expect(
        service.setTicketTypes(pat, 'e-42', body),
      ).rejects.toMatchObject({
        problem: { type: '/problems/ticket-type-in-use' },
      });
    });

    it('removes an unused type and updates a kept one', async () => {
      prisma.ticketType.findMany
        .mockReset()
        .mockResolvedValueOnce([
          type(),
          type({ ticketTypeId: 'old', name: 'Old' }),
        ])
        .mockResolvedValueOnce([type()]);
      prisma.reservationItem.count.mockResolvedValue(0);
      prisma.$executeRaw.mockResolvedValue(1);
      await service.setTicketTypes(pat, 'e-42', {
        ticketTypes: [{ name: 'General', price: '25.00', quantity: 900 }],
      });
      expect(prisma.ticketType.delete).toHaveBeenCalledWith({
        where: { ticketTypeId: 'old' },
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });
  });
});
