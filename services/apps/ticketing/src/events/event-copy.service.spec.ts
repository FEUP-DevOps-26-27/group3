import type { ConsumeMessage } from 'amqplib';
import { InvalidMessageError } from '@app/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { EventCopyService } from './event-copy.service';
import type { UpstreamClient } from './upstream.client';

const venue = {
  placeName: 'Coliseu',
  placeAddress: 'Rua 1, 4000 Porto',
  city: 'Porto',
};

function delivery(occurredAt: string): ConsumeMessage {
  return {
    content: Buffer.from(
      JSON.stringify({ messageId: 'm-1', occurredAt, payload: {} }),
    ),
    fields: { routingKey: 'EventPostponed', exchange: 'events' },
    properties: { headers: { 'x-correlation-id': 'corr-1' } },
  } as unknown as ConsumeMessage;
}

describe('EventCopyService', () => {
  let prisma: PrismaMock;
  let upstream: { fetchEvent: jest.Mock; fetchVenue: jest.Mock };
  let service: EventCopyService;

  beforeEach(() => {
    prisma = prismaMock();
    upstream = { fetchEvent: jest.fn(), fetchVenue: jest.fn() };
    service = new EventCopyService(
      prisma as unknown as PrismaService,
      upstream as unknown as UpstreamClient,
    );
  });

  describe('handleEventPublished', () => {
    const published = {
      eventId: 'e-42',
      promoterId: 'pat',
      title: 'Concert',
      category: 'MUSIC',
      startDateTime: '2027-01-01T21:00:00.000Z',
      endDateTime: '2027-01-01T23:00:00.000Z',
      placeId: 'p-1',
      reservationId: 'b-1',
      maxTickets: 1200,
    };

    it('stores the event and reads its venue from Places', async () => {
      prisma.eventCopy.upsert.mockResolvedValue({
        eventId: 'e-42',
        placeId: 'p-1',
        placeName: null,
      });
      upstream.fetchVenue.mockResolvedValue(venue);

      await service.handleEventPublished(published);

      const args = prisma.eventCopy.upsert.mock.calls[0][0];
      expect(args.create).toMatchObject({
        eventId: 'e-42',
        promoterId: 'pat',
        maxTickets: 1200,
      });
      expect(args.create).not.toHaveProperty('category');
      expect(args.update).toEqual({});
      expect(prisma.eventCopy.updateMany).toHaveBeenCalledWith({
        where: { eventId: 'e-42', placeId: 'p-1' },
        data: venue,
      });
    });

    it('does not read the venue again for a redelivery', async () => {
      prisma.eventCopy.upsert.mockResolvedValue({
        eventId: 'e-42',
        placeId: 'p-1',
        placeName: 'Coliseu',
      });
      await service.handleEventPublished(published);
      expect(upstream.fetchVenue).not.toHaveBeenCalled();
    });

    it('dead-letters an invalid message', async () => {
      await expect(
        service.handleEventPublished({ eventId: 'e-42' }),
      ).rejects.toThrow(InvalidMessageError);
    });
  });

  it('moves the dates and opens the refund window on EventPostponed (FR-19)', async () => {
    prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
    await service.handleEventPostponed(
      {
        eventId: 'e-42',
        reservationId: 'b-2',
        previousStartDateTime: '2027-01-01T21:00:00.000Z',
        previousEndDateTime: '2027-01-01T23:00:00.000Z',
        newStartDateTime: '2027-01-20T21:00:00.000Z',
        newEndDateTime: '2027-01-20T23:00:00.000Z',
      },
      delivery('2026-12-01T10:00:00.000Z'),
    );
    expect(prisma.eventCopy.updateMany).toHaveBeenCalledWith({
      where: { eventId: 'e-42' },
      data: {
        startDateTime: new Date('2027-01-20T21:00:00.000Z'),
        endDateTime: new Date('2027-01-20T23:00:00.000Z'),
        rescheduledAt: new Date('2026-12-01T10:00:00.000Z'),
      },
    });
  });

  it('moves the venue on EventPlaceChanged', async () => {
    prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
    upstream.fetchVenue.mockResolvedValue(undefined);
    await service.handleEventPlaceChanged({
      eventId: 'e-42',
      previousPlaceId: 'p-1',
      newPlaceId: 'p-2',
      newReservationId: 'b-3',
      placeName: 'Pavilhão',
      city: 'Lisboa',
      maxTickets: 800,
    });
    expect(prisma.eventCopy.updateMany.mock.calls[0][0].data).toMatchObject({
      placeId: 'p-2',
      placeName: 'Pavilhão',
      city: 'Lisboa',
      maxTickets: 800,
    });
    expect(upstream.fetchVenue).toHaveBeenCalledWith('p-2');
  });

  it('ignores a change for an unknown event', async () => {
    prisma.eventCopy.updateMany.mockResolvedValue({ count: 0 });
    await service.handleEventPlaceChanged({
      eventId: 'e-0',
      newPlaceId: 'p-2',
      maxTickets: 10,
    });
    expect(upstream.fetchVenue).not.toHaveBeenCalled();
  });

  it('updates the title and maximum on EventUpdated', async () => {
    prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
    await service.handleEventUpdated({ eventId: 'e-42', maxTickets: 900 });
    expect(prisma.eventCopy.updateMany).toHaveBeenCalledWith({
      where: { eventId: 'e-42' },
      data: { maxTickets: 900 },
    });
  });

  describe('handleEventCancelled (FR-20)', () => {
    it('releases holds and cancels every valid ticket, one refund request per holder', async () => {
      prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
      prisma.reservation.findMany.mockResolvedValue([
        {
          reservationId: 'r-1',
          eventId: 'e-42',
          items: [{ ticketTypeId: 'tt-1', quantity: 2 }],
        },
      ]);
      prisma.reservation.updateMany.mockResolvedValue({ count: 1 });
      const price = new Prisma.Decimal('25.00');
      prisma.ticket.findMany.mockResolvedValue([
        { ticketId: 't-1', reservationId: 'r-2', holderUserId: 'ana', price },
        { ticketId: 't-2', reservationId: 'r-2', holderUserId: 'ana', price },
        { ticketId: 't-3', reservationId: 'r-3', holderUserId: 'bob', price },
      ]);

      await service.handleEventCancelled({
        eventId: 'e-42',
        reason: 'x',
        reservationId: null,
      });

      expect(prisma.ticketType.update).toHaveBeenCalledWith({
        where: { ticketTypeId: 'tt-1' },
        data: { held: { decrement: 2 } },
      });
      expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
        where: { ticketId: { in: ['t-1', 't-2', 't-3'] }, status: 'VALID' },
        data: { status: 'CANCELLED' },
      });
      const messages = prisma.outboxMessage.create.mock.calls.map(
        (c) => c[0].data,
      );
      expect(messages.map((m) => m.type)).toEqual([
        'ReservationCancelled',
        'TicketsCancelled',
        'TicketsCancelled',
      ]);
      expect(messages[1].payload).toMatchObject({
        holderUserId: 'ana',
        reason: 'EVENT_CANCELLED',
      });
      expect(messages[1].payload.tickets).toHaveLength(2);
    });

    it('does nothing more for a redelivery', async () => {
      prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
      prisma.reservation.findMany.mockResolvedValue([]);
      prisma.ticket.findMany.mockResolvedValue([]);
      await service.handleEventCancelled({ eventId: 'e-42' });
      expect(prisma.outboxMessage.create).not.toHaveBeenCalled();
    });

    it('ignores an unknown event', async () => {
      prisma.eventCopy.updateMany.mockResolvedValue({ count: 0 });
      await service.handleEventCancelled({ eventId: 'e-0' });
      expect(prisma.reservation.findMany).not.toHaveBeenCalled();
    });
  });

  it('expires valid tickets on EventCompleted (FR-21)', async () => {
    prisma.eventCopy.updateMany.mockResolvedValue({ count: 1 });
    await service.handleEventCompleted({
      eventId: 'e-42',
      placeId: 'p-1',
      completedAt: '2027-01-02T00:00:00.000Z',
    });
    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
      where: { eventId: 'e-42', status: 'VALID' },
      data: { status: 'EXPIRED' },
    });
  });

  describe('findOrFetch', () => {
    it('returns our copy', async () => {
      prisma.eventCopy.findUnique.mockResolvedValue({ eventId: 'e-42' });
      await expect(service.findOrFetch('e-42')).resolves.toEqual({
        eventId: 'e-42',
      });
      expect(upstream.fetchEvent).not.toHaveBeenCalled();
    });

    it('asks Group 2 for an event we lack and stores it', async () => {
      prisma.eventCopy.findUnique.mockResolvedValue(null);
      upstream.fetchEvent.mockResolvedValue({
        eventId: 'e-42',
        placeId: 'p-1',
      });
      upstream.fetchVenue.mockResolvedValue(venue);
      prisma.eventCopy.upsert.mockResolvedValue({ eventId: 'e-42' });
      await expect(service.findOrFetch('e-42')).resolves.toEqual({
        eventId: 'e-42',
      });
      expect(prisma.eventCopy.upsert.mock.calls[0][0].create).toMatchObject({
        eventId: 'e-42',
        ...venue,
      });
    });

    it('returns null when Group 2 does not know it either', async () => {
      prisma.eventCopy.findUnique.mockResolvedValue(null);
      upstream.fetchEvent.mockResolvedValue(undefined);
      await expect(service.findOrFetch('e-0')).resolves.toBeNull();
    });
  });
});
