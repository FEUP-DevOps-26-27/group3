import { Injectable, Logger } from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import { z } from 'zod';
import {
  Exchanges,
  MessageTypes,
  messageContext,
  OnMessage,
  parsePayload,
  type TicketsCancelled,
} from '@app/common';
import type { EventCopy } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { enqueue } from '../shared/outbox';
import { money, releaseHold } from '../shared/holds';
import { UpstreamClient } from './upstream.client';

const id = z.string().min(1);
const isoDate = z.iso.datetime({ offset: true });

const eventPublished = z.object({
  eventId: id,
  promoterId: id,
  title: z.string().min(1),
  startDateTime: isoDate,
  endDateTime: isoDate,
  placeId: id,
  maxTickets: z.number().int().positive(),
});
const eventPostponed = z.object({
  eventId: id,
  newStartDateTime: isoDate,
  newEndDateTime: isoDate,
});
const eventPlaceChanged = z.object({
  eventId: id,
  newPlaceId: id,
  placeName: z.string().optional(),
  city: z.string().optional(),
  maxTickets: z.number().int().positive(),
});
const eventUpdated = z.object({
  eventId: id,
  title: z.string().min(1).optional(),
  maxTickets: z.number().int().positive().optional(),
});
const eventEnded = z.object({ eventId: id });

function changedAt(message?: ConsumeMessage): Date {
  // The message's own time, so a redelivery gives the same result.
  const occurredAt = message ? messageContext(message).occurredAt : undefined;
  const date = occurredAt ? new Date(occurredAt) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

@Injectable()
export class EventCopyService {
  private readonly logger = new Logger(EventCopyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly upstream: UpstreamClient,
  ) {}

  async findOrFetch(eventId: string): Promise<EventCopy | null> {
    const event = await this.prisma.eventCopy.findUnique({
      where: { eventId },
    });
    if (event) {
      return event;
    }
    const fetched = await this.upstream.fetchEvent(eventId);
    if (!fetched) {
      return null;
    }
    const venue = await this.upstream.fetchVenue(fetched.placeId);
    return this.prisma.eventCopy.upsert({
      where: { eventId },
      create: { ...fetched, eventId, ...venue },
      update: {},
    });
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventPublished,
    queue: `g3.ticketing.${MessageTypes.EventPublished}`,
  })
  async handleEventPublished(payload: unknown): Promise<void> {
    const event = parsePayload(eventPublished, payload);
    const stored = await this.prisma.eventCopy.upsert({
      where: { eventId: event.eventId },
      create: {
        ...event,
        startDateTime: new Date(event.startDateTime),
        endDateTime: new Date(event.endDateTime),
      },
      update: {},
    });
    if (!stored.placeName) {
      await this.refreshVenue(stored.eventId, stored.placeId);
    }
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventPostponed,
    queue: `g3.ticketing.${MessageTypes.EventPostponed}`,
  })
  async handleEventPostponed(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const change = parsePayload(eventPostponed, payload);
    await this.updateKnown(change.eventId, {
      startDateTime: new Date(change.newStartDateTime),
      endDateTime: new Date(change.newEndDateTime),
      rescheduledAt: changedAt(message),
    });
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventPlaceChanged,
    queue: `g3.ticketing.${MessageTypes.EventPlaceChanged}`,
  })
  async handleEventPlaceChanged(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const change = parsePayload(eventPlaceChanged, payload);
    const updated = await this.updateKnown(change.eventId, {
      placeId: change.newPlaceId,
      placeName: change.placeName ?? null,
      placeAddress: null,
      city: change.city ?? null,
      maxTickets: change.maxTickets,
      rescheduledAt: changedAt(message),
    });
    if (updated) {
      await this.refreshVenue(change.eventId, change.newPlaceId);
    }
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventUpdated,
    queue: `g3.ticketing.${MessageTypes.EventUpdated}`,
  })
  async handleEventUpdated(payload: unknown): Promise<void> {
    const change = parsePayload(eventUpdated, payload);
    await this.updateKnown(change.eventId, {
      ...(change.title !== undefined && { title: change.title }),
      ...(change.maxTickets !== undefined && { maxTickets: change.maxTickets }),
    });
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventCancelled,
    queue: `g3.ticketing.${MessageTypes.EventCancelled}`,
  })
  async handleEventCancelled(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const { eventId } = parsePayload(eventEnded, payload);
    const correlationId = message
      ? messageContext(message).correlationId
      : undefined;
    await this.prisma.$transaction(
      async (tx) => {
        // Locks the event first, so no reservation can start meanwhile.
        const closed = await tx.eventCopy.updateMany({
          where: { eventId },
          data: { salesStatus: 'CANCELLED' },
        });
        if (closed.count === 0) {
          this.logger.warn({
            eventId,
            msg: 'EventCancelled for an unknown event',
          });
          return;
        }

        const held = await tx.reservation.findMany({
          where: { eventId, status: 'HELD' },
          include: { items: true },
        });
        for (const reservation of held) {
          const cancelled = await tx.reservation.updateMany({
            where: { reservationId: reservation.reservationId, status: 'HELD' },
            data: { status: 'CANCELLED' },
          });
          if (cancelled.count === 1) {
            await releaseHold(tx, reservation);
            await enqueue(
              tx,
              MessageTypes.ReservationCancelled,
              { reservationId: reservation.reservationId },
              correlationId,
            );
          }
        }

        const tickets = await tx.ticket.findMany({
          where: { eventId, status: 'VALID' },
          orderBy: { ticketId: 'asc' },
        });
        if (tickets.length === 0) {
          return;
        }
        await tx.ticket.updateMany({
          where: {
            ticketId: { in: tickets.map((t) => t.ticketId) },
            status: 'VALID',
          },
          data: { status: 'CANCELLED' },
        });
        const byHolder = new Map<string, typeof tickets>();
        for (const ticket of tickets) {
          byHolder.set(ticket.holderUserId, [
            ...(byHolder.get(ticket.holderUserId) ?? []),
            ticket,
          ]);
        }
        for (const [holderUserId, own] of byHolder) {
          const cancelledTickets: TicketsCancelled = {
            eventId,
            holderUserId,
            reason: 'EVENT_CANCELLED',
            tickets: own.map((t) => ({
              ticketId: t.ticketId,
              reservationId: t.reservationId,
              price: money(t.price),
            })),
          };
          await enqueue(
            tx,
            MessageTypes.TicketsCancelled,
            cancelledTickets,
            correlationId,
          );
        }
      },
      { timeout: 30_000 },
    );
  }

  @OnMessage({
    exchange: Exchanges.EVENTS,
    type: MessageTypes.EventCompleted,
    queue: `g3.ticketing.${MessageTypes.EventCompleted}`,
  })
  async handleEventCompleted(payload: unknown): Promise<void> {
    const { eventId } = parsePayload(eventEnded, payload);
    await this.prisma.$transaction(async (tx) => {
      const closed = await tx.eventCopy.updateMany({
        where: { eventId, salesStatus: { not: 'CANCELLED' } },
        data: { salesStatus: 'COMPLETED' },
      });
      if (closed.count === 0) {
        return;
      }
      await tx.ticket.updateMany({
        where: { eventId, status: 'VALID' },
        data: { status: 'EXPIRED' },
      });
    });
  }

  private async updateKnown(
    eventId: string,
    data: Parameters<PrismaService['eventCopy']['updateMany']>[0]['data'],
  ): Promise<boolean> {
    const { count } = await this.prisma.eventCopy.updateMany({
      where: { eventId },
      data,
    });
    if (count === 0) {
      this.logger.warn({ eventId, msg: 'Change for an event we do not know' });
    }
    return count > 0;
  }

  private async refreshVenue(eventId: string, placeId: string): Promise<void> {
    const venue = await this.upstream.fetchVenue(placeId);
    if (venue) {
      await this.prisma.eventCopy.updateMany({
        where: { eventId, placeId },
        data: venue,
      });
    }
  }
}
