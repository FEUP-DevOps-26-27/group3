import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Caller, MessageTypes, type TicketsCancelled } from '@app/common';
import type { EventCopy, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { lockEvent, money } from '../shared/holds';
import { enqueue } from '../shared/outbox';
import { isUuid } from '../shared/ids';
import { Problems } from '../shared/problems';
import type { MyTicketsQuery, TicketPage, TicketView } from './ticket.schemas';

const HOUR_MS = 60 * 60 * 1000;
export const RETURN_LIMIT_MS = 48 * HOUR_MS;
export const RESCHEDULE_WINDOW_MS = 14 * 24 * HOUR_MS;

export function canReturn(
  event: Pick<EventCopy, 'startDateTime' | 'rescheduledAt'>,
  now = new Date(),
): boolean {
  if (event.startDateTime.getTime() - now.getTime() > RETURN_LIMIT_MS) {
    return true;
  }
  return (
    event.rescheduledAt !== null &&
    now.getTime() - event.rescheduledAt.getTime() < RESCHEDULE_WINDOW_MS
  );
}

const withDetails = {
  event: true,
  ticketType: { select: { name: true } },
} as const;
type FullTicket = Prisma.TicketGetPayload<{ include: typeof withDetails }>;

@Injectable()
export class TicketsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyTickets(
    caller: Caller,
    query: MyTicketsQuery,
  ): Promise<TicketPage> {
    const where: Prisma.TicketWhereInput = {
      holderUserId: caller.userId,
      ...(query.status && { status: query.status }),
      ...(query.eventId && { eventId: query.eventId }),
    };
    const [tickets, total] = await Promise.all([
      this.prisma.ticket.findMany({
        where,
        include: withDetails,
        orderBy: [{ event: { startDateTime: 'desc' } }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.ticket.count({ where }),
    ]);
    return {
      items: tickets.map((t) => this.view(t)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async getTicket(caller: Caller, ticketId: string): Promise<TicketView> {
    return this.view(await this.findOwn(caller, ticketId));
  }

  async returnTicket(
    caller: Caller,
    ticketId: string,
    correlationId?: string,
  ): Promise<TicketView> {
    const ticket = await this.findOwn(caller, ticketId);
    if (ticket.status !== 'VALID') {
      throw Problems.ticketNotValid(ticket.status);
    }
    if (!canReturn(ticket.event)) {
      throw Problems.refundWindowClosed();
    }
    await this.prisma.$transaction(async (tx) => {
      await lockEvent(tx, ticket.eventId);
      const { count } = await tx.ticket.updateMany({
        where: { ticketId, status: 'VALID' },
        data: { status: 'RETURNED' },
      });
      if (count === 0) {
        const now = await tx.ticket.findUniqueOrThrow({ where: { ticketId } });
        throw Problems.ticketNotValid(now.status);
      }
      await tx.ticketType.update({
        where: { ticketTypeId: ticket.ticketTypeId },
        data: { returned: { increment: 1 } },
      });
      await tx.eventCopy.update({
        where: { eventId: ticket.eventId },
        data: { taken: { decrement: 1 } },
      });
      const message: TicketsCancelled = {
        eventId: ticket.eventId,
        holderUserId: ticket.holderUserId,
        reason: 'RETURNED',
        tickets: [
          {
            ticketId,
            reservationId: ticket.reservationId,
            price: money(ticket.price),
          },
        ],
      };
      await enqueue(tx, MessageTypes.TicketsCancelled, message, correlationId);
    });
    return this.view({ ...ticket, status: 'RETURNED' });
  }

  private async findOwn(caller: Caller, ticketId: string): Promise<FullTicket> {
    const ticket = isUuid(ticketId)
      ? await this.prisma.ticket.findUnique({
          where: { ticketId },
          include: withDetails,
        })
      : null;
    if (!ticket) {
      throw new NotFoundException(`Unknown ticket ${ticketId}`);
    }
    if (ticket.holderUserId !== caller.userId) {
      throw new ForbiddenException('This ticket belongs to another user');
    }
    return ticket;
  }

  private view(ticket: FullTicket): TicketView {
    return {
      ticketId: ticket.ticketId,
      reservationId: ticket.reservationId,
      status: ticket.status,
      event: {
        eventId: ticket.event.eventId,
        title: ticket.event.title,
        startDateTime: ticket.event.startDateTime.toISOString(),
        endDateTime: ticket.event.endDateTime.toISOString(),
      },
      venue: {
        placeId: ticket.event.placeId,
        name: ticket.event.placeName,
        address: ticket.event.placeAddress,
        city: ticket.event.city,
      },
      ticketType: {
        ticketTypeId: ticket.ticketTypeId,
        name: ticket.ticketType.name,
      },
      price: money(ticket.price),
      currency: 'EUR',
    };
  }
}
