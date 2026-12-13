import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Caller } from '@app/common';
import {
  Prisma,
  type EventCopy,
  type TicketType,
} from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Problems } from '../shared/problems';
import { money } from '../shared/holds';
import type { Availability, Sales, SetTicketTypes } from './catalogue.schemas';
import { EventCopyService } from './event-copy.service';

export const PROMOTER_ROLE = 'promoter';
/** `X-Service-Name` of Group 2's Events service */
export const EVENTS_SERVICE = 'events';

export function availableOf(
  type: Pick<TicketType, 'quantity' | 'sold' | 'returned' | 'held'>,
): number {
  return type.quantity - (type.sold - type.returned) - type.held;
}

export function takenOf(
  type: Pick<TicketType, 'sold' | 'returned' | 'held'>,
): number {
  return type.sold - type.returned + type.held;
}

@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventCopyService,
  ) {}

  async getAvailability(eventId: string): Promise<Availability> {
    const event = await this.prisma.eventCopy.findUnique({
      where: { eventId },
      include: { ticketTypes: { orderBy: { price: 'asc' } } },
    });
    if (!event) {
      throw new NotFoundException(`Unknown event ${eventId}`);
    }
    return {
      eventId: event.eventId,
      title: event.title,
      salesStatus: event.salesStatus,
      startDateTime: event.startDateTime.toISOString(),
      ticketTypes: event.ticketTypes.map((type) => ({
        ticketTypeId: type.ticketTypeId,
        name: type.name,
        price: money(type.price),
        available: Math.max(0, availableOf(type)),
      })),
      currency: 'EUR',
    };
  }

  async getEventSales(caller: Caller, eventId: string): Promise<Sales> {
    const event = await this.prisma.eventCopy.findUnique({
      where: { eventId },
      include: { ticketTypes: { orderBy: { createdAt: 'asc' } } },
    });
    if (!event) {
      throw new NotFoundException(`Unknown event ${eventId}`);
    }
    if (caller.service !== EVENTS_SERVICE) this.assertOwner(caller, event);
    return this.salesOf(event, event.ticketTypes);
  }

  async setTicketTypes(
    caller: Caller,
    eventId: string,
    body: SetTicketTypes,
  ): Promise<Sales> {
    const event = await this.events.findOrFetch(eventId);
    if (!event) {
      throw new NotFoundException(`Unknown event ${eventId}`);
    }
    this.assertOwner(caller, event);

    return this.prisma.$transaction(async (tx) => {
      // Locks the event so changes to its types run one after the other. The
      // updates below re-check what is taken, so a reservation made meanwhile
      // cannot slip through.
      const [locked] = await tx.$queryRaw<EventCopy[]>`
        SELECT event_id AS "eventId", max_tickets AS "maxTickets", sales_status AS "salesStatus"
        FROM event_copy WHERE event_id = ${eventId} FOR UPDATE`;
      if (
        locked.salesStatus === 'CANCELLED' ||
        locked.salesStatus === 'COMPLETED'
      ) {
        throw Problems.salesNotOpen(`The event is ${locked.salesStatus}`);
      }
      const total = body.ticketTypes.reduce((sum, t) => sum + t.quantity, 0);
      if (total > locked.maxTickets) {
        throw Problems.overMaxTickets(total, locked.maxTickets);
      }

      const current = await tx.ticketType.findMany({ where: { eventId } });
      const wanted = new Map(body.ticketTypes.map((t) => [t.name, t]));

      for (const type of current) {
        if (wanted.has(type.name)) {
          continue;
        }
        if (takenOf(type) > 0 || type.sold > 0) {
          throw Problems.ticketTypeInUse(
            `"${type.name}" has tickets sold or held and cannot be removed`,
          );
        }
        const used = await tx.reservationItem.count({
          where: { ticketTypeId: type.ticketTypeId },
        });
        if (used > 0) {
          throw Problems.ticketTypeInUse(
            `"${type.name}" has been reserved before and cannot be removed`,
          );
        }
        await tx.ticketType.delete({
          where: { ticketTypeId: type.ticketTypeId },
        });
      }

      for (const wantedType of body.ticketTypes) {
        const existing = current.find((t) => t.name === wantedType.name);
        const price = new Prisma.Decimal(wantedType.price);
        if (!existing) {
          await tx.ticketType.create({
            data: {
              eventId,
              name: wantedType.name,
              price,
              quantity: wantedType.quantity,
            },
          });
          continue;
        }
        const samePrice = existing.price.equals(price);
        const updated = await tx.$executeRaw`
          UPDATE ticket_type
          SET quantity = ${wantedType.quantity}, price = ${price}::numeric, updated_at = now()
          WHERE ticket_type_id = ${existing.ticketTypeId}::uuid
            AND (sold - returned) + held <= ${wantedType.quantity}
            AND (${samePrice}::boolean OR (sold = 0 AND held = 0))`;
        if (updated === 0) {
          throw Problems.ticketTypeInUse(
            samePrice
              ? `"${existing.name}" cannot go below its ${takenOf(existing)} tickets sold or held`
              : `"${existing.name}" has tickets sold or held, so its price cannot change`,
          );
        }
      }

      const types = await tx.ticketType.findMany({
        where: { eventId },
        orderBy: { createdAt: 'asc' },
      });
      const opened = await tx.eventCopy.update({
        where: { eventId },
        data: { salesStatus: types.length > 0 ? 'OPEN' : 'NOT_OPEN' },
      });
      return this.salesOf(opened, types);
    });
  }

  private assertOwner(
    caller: Caller,
    event: Pick<EventCopy, 'promoterId'>,
  ): void {
    if (!caller.roles.includes(PROMOTER_ROLE)) {
      throw new ForbiddenException(`Requires the ${PROMOTER_ROLE} role`);
    }
    if (caller.userId !== event.promoterId) {
      throw new ForbiddenException(
        'Only the promoter of this event can do this',
      );
    }
  }

  private salesOf(event: EventCopy, types: TicketType[]): Sales {
    return {
      eventId: event.eventId,
      salesStatus: event.salesStatus,
      maxTickets: event.maxTickets,
      taken: event.taken,
      ticketTypes: types.map((type) => ({
        ticketTypeId: type.ticketTypeId,
        name: type.name,
        price: money(type.price),
        quantity: type.quantity,
        sold: type.sold,
        returned: type.returned,
        held: type.held,
        available: Math.max(0, availableOf(type)),
      })),
    };
  }
}
