import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import { z } from 'zod';
import {
  type Caller,
  Exchanges,
  MessageTypes,
  messageContext,
  OnMessage,
  parsePayload,
  type VenueChargeCreated,
  type VenueChargePaid,
} from '@app/common';
import { Prisma, type VenueCharge } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { issueInvoice } from '../invoices/invoices.service';
import {
  isUniqueViolation,
  PaymentsService,
} from '../payments/payments.service';
import type { PaymentView, PayVenueCharge } from '../payments/payment.schemas';
import { PaymentProvider } from '../provider/payment-provider';
import { isUuid } from '../shared/ids';
import { dueOf, money } from '../shared/money';
import { enqueue } from '../shared/outbox';
import { Problems } from '../shared/problems';
import type {
  MyVenueChargesQuery,
  VenueChargePage,
  VenueChargeView,
} from './venue-charge.schemas';

const bookingConfirmed = z.object({
  bookingId: z.string().min(1),
  eventId: z.string().min(1),
  promoterId: z.string().min(1),
  venueManagerId: z.string().min(1),
  lastDay: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  amount: z.union([
    z.string().regex(/^\d+(\.\d{1,2})?$/),
    z.number().nonnegative(),
  ]),
  replacesBookingId: z.string().min(1).nullish(),
});
const bookingCancelled = z.object({ bookingId: z.string().min(1) });

export function dayOf(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

@Injectable()
export class VenueChargesService {
  private readonly logger = new Logger(VenueChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
  ) {}

  /** A promoter's own charges, or every charge for an admin. */
  async getVenueCharges(
    caller: Caller,
    query: MyVenueChargesQuery,
  ): Promise<VenueChargePage> {
    const where: Prisma.VenueChargeWhereInput = {
      ...(!caller.roles.includes('admin') && { promoterId: caller.userId }),
      ...(query.status && { status: query.status }),
      ...(query.eventId && { eventId: query.eventId }),
    };
    const [charges, total] = await Promise.all([
      this.prisma.venueCharge.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.venueCharge.count({ where }),
    ]);
    return {
      items: charges.map(viewOf),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async payVenueCharge(
    caller: Caller,
    chargeId: string,
    idempotencyKey: string,
    body: PayVenueCharge,
    correlationId?: string,
  ): Promise<PaymentView> {
    const earlier = await this.payments.replay(caller, idempotencyKey);
    if (earlier) {
      return earlier;
    }
    const charge = isUuid(chargeId)
      ? await this.prisma.venueCharge.findUnique({ where: { chargeId } })
      : null;
    if (!charge) {
      throw new NotFoundException(`Unknown venue charge ${chargeId}`);
    }
    if (charge.promoterId !== caller.userId) {
      throw new ForbiddenException(
        'This venue charge belongs to another promoter',
      );
    }
    assertPayable(charge);

    const due = dueOf(charge.amount, charge.credit);
    const data = {
      purpose: 'VENUE_RENTAL' as const,
      chargeId,
      userId: caller.userId,
      amount: due,
      idempotencyKey,
      billingDetails: body.billingDetails,
    };
    const decision = await this.provider.charge(
      body.paymentToken,
      money(due),
      idempotencyKey,
    );
    if (!decision.approved) {
      await this.payments.saveFailed(data);
      throw Problems.paymentDeclined(decision.reason);
    }

    try {
      const payment = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.venueCharge.updateMany({
          where: { chargeId, status: 'PENDING' },
          data: { status: 'PAID' },
        });
        if (count === 0) {
          const now = await tx.venueCharge.findUniqueOrThrow({
            where: { chargeId },
          });
          assertPayable(now);
        }
        const created = await tx.payment.create({
          data: {
            ...data,
            status: 'CAPTURED',
            providerReference: decision.reference,
          },
        });
        const invoice = await issueInvoice(tx, created);
        const paid: VenueChargePaid = {
          chargeId,
          bookingId: charge.bookingId,
          eventId: charge.eventId,
          promoterId: charge.promoterId,
        };
        await enqueue(tx, MessageTypes.VenueChargePaid, paid, correlationId);
        return {
          ...created,
          refunds: [],
          invoice: { invoiceId: invoice.invoiceId },
        };
      });
      return this.payments.view(payment);
    } catch (err) {
      // Charged, but the charge was paid, cancelled or expired meanwhile: give
      // the money back.
      await this.provider.refund(
        decision.reference!,
        money(due),
        `undo-${idempotencyKey}`,
      );
      if (isUniqueViolation(err)) {
        const winner = await this.payments.replay(caller, idempotencyKey);
        if (winner) {
          return winner;
        }
      }
      throw err;
    }
  }

  async expireDue(now = new Date()): Promise<number> {
    const today = dayOf(now.toISOString());
    const { count } = await this.prisma.venueCharge.updateMany({
      where: { status: 'PENDING', lastDay: { lt: today } },
      data: { status: 'EXPIRED' },
    });
    if (count > 0) {
      this.logger.log({ count, msg: 'Venue charges expired' });
    }
    return count;
  }

  @OnMessage({
    exchange: Exchanges.PLACES,
    type: MessageTypes.BookingConfirmed,
    queue: `g3.billing.${MessageTypes.BookingConfirmed}`,
  })
  async handleBookingConfirmed(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const booking = parsePayload(bookingConfirmed, payload);
    const correlationId = message
      ? messageContext(message).correlationId
      : undefined;
    const amount = new Prisma.Decimal(booking.amount);
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockBooking(tx, booking.bookingId);
        const known =
          (await tx.cancelledBooking.findUnique({
            where: { bookingId: booking.bookingId },
          })) ??
          (await tx.venueCharge.findUnique({
            where: { bookingId: booking.bookingId },
          }));
        // Cancelled before it arrived, or a redelivery.
        if (known) {
          return;
        }

        let credit = new Prisma.Decimal(0);
        let replacesChargeId: string | null = null;
        const replaced = booking.replacesBookingId
          ? await tx.venueCharge.findUnique({
              where: { bookingId: booking.replacesBookingId },
            })
          : null;
        if (replaced?.status === 'PAID') {
          const { count } = await tx.venueCharge.updateMany({
            where: { chargeId: replaced.chargeId, status: 'PAID' },
            data: { status: 'REPLACED' },
          });
          if (count === 1) {
            credit = await this.paidFor(tx, replaced);
            replacesChargeId = replaced.chargeId;
          }
        } else if (replaced?.status === 'PENDING') {
          await tx.venueCharge.updateMany({
            where: { chargeId: replaced.chargeId, status: 'PENDING' },
            data: { status: 'CANCELLED' },
          });
        }

        const due = dueOf(amount, credit);
        const charge = await tx.venueCharge.create({
          data: {
            bookingId: booking.bookingId,
            eventId: booking.eventId,
            promoterId: booking.promoterId,
            venueManagerId: booking.venueManagerId,
            lastDay: dayOf(booking.lastDay),
            amount,
            credit,
            replacesChargeId,
            status: due.isZero() && replacesChargeId ? 'PAID' : 'PENDING',
          },
        });
        const created: VenueChargeCreated = {
          chargeId: charge.chargeId,
          bookingId: charge.bookingId,
          eventId: charge.eventId,
          promoterId: charge.promoterId,
          amountDue: money(due),
        };
        await enqueue(
          tx,
          MessageTypes.VenueChargeCreated,
          created,
          correlationId,
        );
        if (charge.status === 'PAID') {
          const paid: VenueChargePaid = {
            chargeId: charge.chargeId,
            bookingId: charge.bookingId,
            eventId: charge.eventId,
            promoterId: charge.promoterId,
          };
          await enqueue(tx, MessageTypes.VenueChargePaid, paid, correlationId);
        }
      });
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
    }
  }

  @OnMessage({
    exchange: Exchanges.PLACES,
    type: MessageTypes.BookingCancelled,
    queue: `g3.billing.${MessageTypes.BookingCancelled}`,
  })
  async handleBookingCancelled(payload: unknown): Promise<void> {
    const { bookingId } = parsePayload(bookingCancelled, payload);
    await this.prisma.$transaction(async (tx) => {
      await lockBooking(tx, bookingId);
      const charge = await tx.venueCharge.findUnique({ where: { bookingId } });
      if (!charge) {
        await tx.cancelledBooking.upsert({
          where: { bookingId },
          create: { bookingId },
          update: {},
        });
        return;
      }
      await tx.venueCharge.updateMany({
        where: { bookingId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });
  }

  private async paidFor(
    tx: Prisma.TransactionClient,
    charge: VenueCharge,
  ): Promise<Prisma.Decimal> {
    const payments = await tx.payment.findMany({
      where: { chargeId: charge.chargeId, status: 'CAPTURED' },
      select: { amount: true },
    });
    return payments.reduce((sum, p) => sum.plus(p.amount), charge.credit);
  }
}

// BookingConfirmed and BookingCancelled arrive on different queues and can run
// at the same time, so their handlers are serialised per booking.
async function lockBooking(
  tx: Prisma.TransactionClient,
  bookingId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bookingId}))`;
}

function assertPayable(charge: VenueCharge): void {
  switch (charge.status) {
    case 'PAID':
    case 'REPLACED':
      throw Problems.chargeAlreadyPaid();
    case 'CANCELLED':
      throw Problems.chargeCancelled();
    case 'EXPIRED':
      throw Problems.chargeExpired();
  }
}

export function viewOf(charge: VenueCharge): VenueChargeView {
  return {
    chargeId: charge.chargeId,
    bookingId: charge.bookingId,
    eventId: charge.eventId,
    lastDay: charge.lastDay.toISOString().slice(0, 10),
    amount: money(charge.amount),
    credit: money(charge.credit),
    amountDue: money(dueOf(charge.amount, charge.credit)),
    status: charge.status,
    replacesChargeId: charge.replacesChargeId,
    createdAt: charge.createdAt.toISOString(),
  };
}
