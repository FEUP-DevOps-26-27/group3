import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConsumeMessage } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  type Caller,
  Exchanges,
  MessageTypes,
  messageContext,
  OnMessage,
  parsePayload,
  type ReservationCreated,
  type TicketsIssued,
} from '@app/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { EventCopyService } from '../events/event-copy.service';
import { lockEvent, money, releaseHold } from '../shared/holds';
import { enqueue } from '../shared/outbox';
import { isUuid } from '../shared/ids';
import { Problems } from '../shared/problems';
import type { CreateReservation, ReservationView } from './reservation.schemas';

const paymentAuthorised = z.object({
  paymentId: z.string().min(1),
  reservationId: z.string().min(1),
  amount: z.string().optional(),
});

export const EXPIRY_BATCH_SIZE = 100;

const withItems = {
  items: true,
  tickets: { select: { ticketId: true } },
} as const;
type FullReservation = Prisma.ReservationGetPayload<{
  include: typeof withItems;
}>;

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);
  private readonly holdMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventCopyService,
    config: ConfigService,
  ) {
    this.holdMs = config.get<number>('RESERVATION_HOLD_SECONDS', 600) * 1000;
  }

  async createReservation(
    caller: Caller,
    body: CreateReservation,
    correlationId?: string,
  ): Promise<ReservationView> {
    const event = await this.events.findOrFetch(body.eventId);
    if (!event) {
      throw Problems.unknownEvent(body.eventId);
    }
    if (event.salesStatus !== 'OPEN') {
      throw Problems.salesNotOpen(
        event.salesStatus === 'NOT_OPEN'
          ? 'The promoter has not set up ticket types yet'
          : `The event is ${event.salesStatus}`,
      );
    }
    const ids = body.items.map((item) => item.ticketTypeId);
    const known = await this.prisma.ticketType.count({
      where: { eventId: body.eventId, ticketTypeId: { in: ids } },
    });
    if (known !== ids.length) {
      throw new UnprocessableEntityException(
        'A ticket type does not belong to this event',
      );
    }

    const totalQuantity = body.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    const items = [...body.items].sort((a, b) =>
      a.ticketTypeId.localeCompare(b.ticketTypeId),
    );

    const reservation = await this.prisma.$transaction(async (tx) => {
      // Conditional updates, so two requests for the last ticket cannot both
      // succeed (NFR-1). Any failure rolls the whole reservation back.
      const withinMax = await tx.$executeRaw`
        UPDATE event_copy SET taken = taken + ${totalQuantity}, updated_at = now()
        WHERE event_id = ${body.eventId}
          AND sales_status = 'OPEN'
          AND taken + ${totalQuantity} <= max_tickets`;
      if (withinMax === 0) {
        const current = await tx.eventCopy.findUnique({
          where: { eventId: body.eventId },
        });
        throw current?.salesStatus === 'OPEN'
          ? Problems.notEnoughTickets(
              "The event's maximum number of tickets would be exceeded",
            )
          : Problems.salesNotOpen(`The event is ${current?.salesStatus}`);
      }
      for (const item of items) {
        const held = await tx.$executeRaw`
          UPDATE ticket_type SET held = held + ${item.quantity}, updated_at = now()
          WHERE ticket_type_id = ${item.ticketTypeId}::uuid
            AND event_id = ${body.eventId}
            AND quantity - (sold - returned) - held >= ${item.quantity}`;
        if (held === 0) {
          throw Problems.notEnoughTickets(
            `Fewer than ${item.quantity} tickets of type ${item.ticketTypeId} are available`,
          );
        }
      }
      // Prices are read after the holds: a type with held tickets cannot change
      // its price.
      const types = await tx.ticketType.findMany({
        where: { ticketTypeId: { in: ids } },
      });
      const priceOf = new Map(types.map((t) => [t.ticketTypeId, t.price]));
      const total = items.reduce(
        (sum, item) =>
          sum.plus(priceOf.get(item.ticketTypeId)!.times(item.quantity)),
        new Prisma.Decimal(0),
      );
      const created = await tx.reservation.create({
        data: {
          eventId: body.eventId,
          holderUserId: caller.userId,
          expiresAt: new Date(Date.now() + this.holdMs),
          total,
          items: {
            create: items.map((item) => ({
              ticketTypeId: item.ticketTypeId,
              quantity: item.quantity,
              unitPrice: priceOf.get(item.ticketTypeId)!,
            })),
          },
        },
        include: withItems,
      });
      const message: ReservationCreated = {
        reservationId: created.reservationId,
        holderUserId: created.holderUserId,
        total: money(created.total),
        expiresAt: created.expiresAt.toISOString(),
      };
      await enqueue(
        tx,
        MessageTypes.ReservationCreated,
        message,
        correlationId,
      );
      return created;
    });
    return this.view(reservation);
  }

  async getReservation(
    caller: Caller,
    reservationId: string,
  ): Promise<ReservationView> {
    return this.view(await this.findOwn(caller, reservationId));
  }

  async cancelReservation(
    caller: Caller,
    reservationId: string,
    correlationId?: string,
  ): Promise<void> {
    const reservation = await this.findOwn(caller, reservationId);
    if (reservation.status !== 'HELD') {
      throw Problems.reservationNotHeld(reservation.status);
    }
    const ended = await this.end(reservation, 'CANCELLED', correlationId);
    if (!ended) {
      const now = await this.prisma.reservation.findUniqueOrThrow({
        where: { reservationId },
      });
      throw Problems.reservationNotHeld(now.status);
    }
  }

  // Returns true when the batch was full, so the timer runs again at once.
  async expireDue(now = new Date()): Promise<boolean> {
    const due = await this.prisma.reservation.findMany({
      where: { status: 'HELD', expiresAt: { lte: now } },
      include: { items: true },
      orderBy: { expiresAt: 'asc' },
      take: EXPIRY_BATCH_SIZE,
    });
    for (const reservation of due) {
      if (await this.end(reservation, 'EXPIRED')) {
        this.logger.log({
          reservationId: reservation.reservationId,
          msg: 'Reservation expired',
        });
      }
    }
    return due.length === EXPIRY_BATCH_SIZE;
  }

  @OnMessage({
    exchange: Exchanges.BILLING,
    type: MessageTypes.PaymentAuthorised,
    queue: `g3.ticketing.${MessageTypes.PaymentAuthorised}`,
  })
  async handlePaymentAuthorised(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const { paymentId, reservationId } = parsePayload(
      paymentAuthorised,
      payload,
    );
    const correlationId = message
      ? messageContext(message).correlationId
      : undefined;
    const known = isUuid(reservationId);
    await this.prisma.$transaction(async (tx) => {
      const confirmed = known
        ? await tx.reservation.updateMany({
            where: {
              reservationId,
              status: 'HELD',
              expiresAt: { gt: new Date() },
            },
            data: { status: 'CONFIRMED' },
          })
        : { count: 0 };
      const reservation = known
        ? await tx.reservation.findUnique({
            where: { reservationId },
            include: { items: true },
          })
        : null;

      if (confirmed.count === 0) {
        // Already issued: a redelivered message.
        if (reservation?.status === 'CONFIRMED') {
          return;
        }
        this.logger.warn({
          reservationId,
          paymentId,
          msg: 'Reservation no longer held; refusing to issue',
        });
        await enqueue(
          tx,
          MessageTypes.IssueRefused,
          { paymentId, reservationId },
          correlationId,
        );
        return;
      }

      const tickets: TicketsIssued['tickets'] = [];
      const rows: Prisma.TicketCreateManyInput[] = [];
      for (const item of reservation!.items) {
        await tx.ticketType.update({
          where: { ticketTypeId: item.ticketTypeId },
          data: {
            held: { decrement: item.quantity },
            sold: { increment: item.quantity },
          },
        });
        for (let i = 0; i < item.quantity; i++) {
          const ticketId = randomUUID();
          rows.push({
            ticketId,
            reservationId,
            ticketTypeId: item.ticketTypeId,
            eventId: reservation!.eventId,
            holderUserId: reservation!.holderUserId,
            price: item.unitPrice,
          });
          tickets.push({
            ticketId,
            ticketTypeId: item.ticketTypeId,
            price: money(item.unitPrice),
          });
        }
      }
      await tx.ticket.createMany({ data: rows });
      const issued: TicketsIssued = {
        reservationId,
        eventId: reservation!.eventId,
        holderUserId: reservation!.holderUserId,
        tickets,
      };
      await enqueue(tx, MessageTypes.TicketsIssued, issued, correlationId);
    });
  }

  private async end(
    reservation: {
      reservationId: string;
      eventId: string;
      items: { ticketTypeId: string; quantity: number }[];
    },
    status: 'CANCELLED' | 'EXPIRED',
    correlationId?: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockEvent(tx, reservation.eventId);
      const { count } = await tx.reservation.updateMany({
        where: { reservationId: reservation.reservationId, status: 'HELD' },
        data: { status },
      });
      if (count === 0) {
        return false;
      }
      await releaseHold(tx, reservation);
      await enqueue(
        tx,
        status === 'EXPIRED'
          ? MessageTypes.ReservationExpired
          : MessageTypes.ReservationCancelled,
        { reservationId: reservation.reservationId },
        correlationId,
      );
      return true;
    });
  }

  private async findOwn(
    caller: Caller,
    reservationId: string,
  ): Promise<FullReservation> {
    const reservation = isUuid(reservationId)
      ? await this.prisma.reservation.findUnique({
          where: { reservationId },
          include: withItems,
        })
      : null;
    if (!reservation) {
      throw new NotFoundException(`Unknown reservation ${reservationId}`);
    }
    if (reservation.holderUserId !== caller.userId) {
      throw new ForbiddenException('This reservation belongs to another user');
    }
    return reservation;
  }

  private view(reservation: FullReservation): ReservationView {
    return {
      reservationId: reservation.reservationId,
      eventId: reservation.eventId,
      status: reservation.status,
      expiresAt: reservation.expiresAt.toISOString(),
      items: reservation.items.map((item) => ({
        ticketTypeId: item.ticketTypeId,
        quantity: item.quantity,
        unitPrice: money(item.unitPrice),
      })),
      total: money(reservation.total),
      currency: 'EUR',
      ticketIds: reservation.tickets.map((t) => t.ticketId),
    };
  }
}
