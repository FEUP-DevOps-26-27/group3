import {
  ConflictException,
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
  type PaymentAuthorised,
  type PaymentSettled,
  type RefundCompleted,
} from '@app/common';
import { Prisma, type Payment } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { issueCreditNote, issueInvoice } from '../invoices/invoices.service';
import { PaymentProvider } from '../provider/payment-provider';
import { isUuid } from '../shared/ids';
import { money } from '../shared/money';
import { enqueue } from '../shared/outbox';
import { Problems } from '../shared/problems';
import type { AuthorisePayment, PaymentView } from './payment.schemas';

const ticketsIssued = z.object({ reservationId: z.string().min(1) });
const issueRefused = z.object({ paymentId: z.string().min(1) });
const ticketsCancelled = z.object({
  tickets: z
    .array(
      z.object({
        ticketId: z.string().min(1),
        reservationId: z.string().min(1),
        price: z.string().regex(/^\d+(\.\d{1,2})?$/),
      }),
    )
    .min(1),
});

const withMoney = {
  refunds: { select: { amount: true } },
  invoice: { select: { invoiceId: true } },
} as const;
type PaymentWithMoney = Prisma.PaymentGetPayload<{ include: typeof withMoney }>;

// Thrown to retry a message later, through the broker's redelivery.
export class NotYetError extends Error {}

export function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: PaymentProvider,
  ) {}

  async authorisePayment(
    caller: Caller,
    idempotencyKey: string,
    body: AuthorisePayment,
    correlationId?: string,
  ): Promise<PaymentView> {
    const earlier = await this.replay(caller, idempotencyKey);
    if (earlier) {
      return earlier;
    }
    const reservation = await this.prisma.reservationCopy.findUnique({
      where: { reservationId: body.reservationId },
    });
    if (!reservation) {
      throw Problems.unknownReservation(body.reservationId);
    }
    if (reservation.holderUserId !== caller.userId) {
      throw new ForbiddenException('This reservation belongs to another user');
    }
    if (reservation.status === 'ENDED' || reservation.expiresAt <= new Date()) {
      throw Problems.reservationNotHeld(
        'The reservation has expired or was cancelled',
      );
    }
    const active = await this.prisma.payment.count({
      where: { reservationId: body.reservationId, status: { not: 'FAILED' } },
    });
    if (active > 0) {
      throw Problems.reservationAlreadyPaid();
    }

    const amount = money(reservation.total);
    const decision = await this.provider.authorise(
      body.paymentToken,
      amount,
      idempotencyKey,
    );
    const data = {
      purpose: 'TICKETS' as const,
      reservationId: body.reservationId,
      userId: caller.userId,
      amount: reservation.total,
      idempotencyKey,
      billingDetails: body.billingDetails,
    };
    if (!decision.approved) {
      await this.saveFailed(data);
      throw Problems.paymentDeclined(decision.reason);
    }

    try {
      const payment = await this.prisma.$transaction(async (tx) => {
        const created = await tx.payment.create({
          data: {
            ...data,
            status: 'AUTHORISED',
            providerReference: decision.reference,
          },
          include: withMoney,
        });
        const message: PaymentAuthorised = {
          paymentId: created.paymentId,
          reservationId: body.reservationId,
          amount,
        };
        await enqueue(
          tx,
          MessageTypes.PaymentAuthorised,
          message,
          correlationId,
        );
        return created;
      });
      return this.view(payment);
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
      // A parallel request won (same key, or another payment for this
      // reservation): undo ours.
      await this.provider.release(decision.reference!);
      const winner = await this.replay(caller, idempotencyKey);
      if (winner) {
        return winner;
      }
      throw Problems.reservationAlreadyPaid();
    }
  }

  async getPayment(caller: Caller, paymentId: string): Promise<PaymentView> {
    const payment = isUuid(paymentId)
      ? await this.prisma.payment.findUnique({
          where: { paymentId },
          include: withMoney,
        })
      : null;
    if (!payment) {
      throw new NotFoundException(`Unknown payment ${paymentId}`);
    }
    if (payment.userId !== caller.userId) {
      throw new ForbiddenException('This payment belongs to another user');
    }
    return this.view(payment);
  }

  async replay(
    caller: Caller,
    idempotencyKey: string,
  ): Promise<PaymentView | undefined> {
    const payment = await this.prisma.payment.findUnique({
      where: { idempotencyKey },
      include: withMoney,
    });
    if (!payment) {
      return undefined;
    }
    if (payment.userId !== caller.userId) {
      throw new ConflictException(
        'This Idempotency-Key was used for another request',
      );
    }
    if (payment.status === 'FAILED') {
      throw Problems.paymentDeclined(
        'Declined earlier; retry with a new Idempotency-Key',
      );
    }
    return this.view(payment);
  }

  async saveFailed(
    data: Omit<Prisma.PaymentUncheckedCreateInput, 'status'>,
  ): Promise<void> {
    try {
      await this.prisma.payment.create({ data: { ...data, status: 'FAILED' } });
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
    }
  }

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.TicketsIssued,
    queue: `g3.billing.${MessageTypes.TicketsIssued}`,
  })
  async capturePayment(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const { reservationId } = parsePayload(ticketsIssued, payload);
    const payment = await this.prisma.payment.findFirst({
      where: { reservationId, purpose: 'TICKETS', status: 'AUTHORISED' },
    });
    // Already captured (a redelivery), or never authorised here.
    if (!payment) {
      return;
    }
    await this.provider.capture(
      payment.providerReference!,
      money(payment.amount),
    );
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { paymentId: payment.paymentId, status: 'AUTHORISED' },
        data: { status: 'CAPTURED' },
      });
      if (count === 0) {
        return;
      }
      await issueInvoice(tx, payment);
      await enqueue(
        tx,
        MessageTypes.PaymentCaptured,
        this.settled(payment),
        correlationOf(message),
      );
    });
  }

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.IssueRefused,
    queue: `g3.billing.${MessageTypes.IssueRefused}`,
  })
  async releaseAuthorisation(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const { paymentId } = parsePayload(issueRefused, payload);
    const payment = isUuid(paymentId)
      ? await this.prisma.payment.findUnique({ where: { paymentId } })
      : null;
    if (payment?.status !== 'AUTHORISED') {
      return;
    }
    await this.provider.release(payment.providerReference!);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { paymentId, status: 'AUTHORISED' },
        data: { status: 'RELEASED' },
      });
      if (count === 1) {
        await enqueue(
          tx,
          MessageTypes.AuthorisationReleased,
          this.settled(payment),
          correlationOf(message),
        );
      }
    });
  }

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.TicketsCancelled,
    queue: `g3.billing.${MessageTypes.TicketsCancelled}`,
  })
  async refundTickets(
    payload: unknown,
    message?: ConsumeMessage,
  ): Promise<void> {
    const { tickets } = parsePayload(ticketsCancelled, payload);
    for (const ticket of tickets) {
      await this.refundTicket(ticket, correlationOf(message));
    }
  }

  private async refundTicket(
    ticket: { ticketId: string; reservationId: string; price: string },
    correlationId?: string,
  ): Promise<void> {
    if (
      await this.prisma.refund.findUnique({
        where: { ticketId: ticket.ticketId },
      })
    ) {
      return;
    }
    const payment = await this.prisma.payment.findFirst({
      where: {
        reservationId: ticket.reservationId,
        purpose: 'TICKETS',
        status: { in: ['AUTHORISED', 'CAPTURED'] },
      },
      include: { invoice: true, refunds: { select: { amount: true } } },
    });
    if (!payment) {
      this.logger.warn({
        ...ticket,
        msg: 'No payment to refund the ticket from',
      });
      return;
    }
    if (payment.status === 'AUTHORISED' || !payment.invoice) {
      throw new NotYetError(`Payment ${payment.paymentId} is not captured yet`);
    }
    const amount = new Prisma.Decimal(ticket.price);
    const refunded = payment.refunds.reduce(
      (sum, r) => sum.plus(r.amount),
      new Prisma.Decimal(0),
    );
    if (refunded.plus(amount).greaterThan(payment.amount)) {
      this.logger.error({
        ...ticket,
        paymentId: payment.paymentId,
        msg: 'Refund would exceed the payment',
      });
      return;
    }

    const reference = await this.provider.refund(
      payment.providerReference!,
      money(amount),
      `refund-${ticket.ticketId}`,
    );
    try {
      await this.prisma.$transaction(async (tx) => {
        const refund = await tx.refund.create({
          data: {
            paymentId: payment.paymentId,
            ticketId: ticket.ticketId,
            amount,
            providerReference: reference,
          },
        });
        await issueCreditNote(tx, refund, payment.invoice!);
        const completed: RefundCompleted = {
          paymentId: payment.paymentId,
          userId: payment.userId,
          amount: money(amount),
          ticketId: ticket.ticketId,
        };
        await enqueue(
          tx,
          MessageTypes.RefundCompleted,
          completed,
          correlationId,
        );
      });
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
    }
  }

  private settled(payment: Payment): PaymentSettled {
    return {
      paymentId: payment.paymentId,
      userId: payment.userId,
      amount: money(payment.amount),
    };
  }

  view(payment: PaymentWithMoney): PaymentView {
    return {
      paymentId: payment.paymentId,
      purpose: payment.purpose,
      reservationId: payment.reservationId,
      chargeId: payment.chargeId,
      status: payment.status,
      amount: money(payment.amount),
      amountRefunded: money(
        payment.refunds.reduce(
          (sum, r) => sum.plus(r.amount),
          new Prisma.Decimal(0),
        ),
      ),
      currency: 'EUR',
      invoiceId: payment.invoice?.invoiceId ?? null,
      createdAt: payment.createdAt.toISOString(),
    };
  }
}

function correlationOf(message?: ConsumeMessage): string | undefined {
  return message ? messageContext(message).correlationId : undefined;
}

export { withMoney };
