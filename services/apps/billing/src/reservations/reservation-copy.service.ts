import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Exchanges, MessageTypes, OnMessage, parsePayload } from '@app/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';

const reservationCreated = z.object({
  reservationId: z.string().min(1),
  holderUserId: z.string().min(1),
  total: z.string().regex(/^\d+(\.\d{1,2})?$/),
  expiresAt: z.iso.datetime({ offset: true }),
});
const reservationEnded = z.object({ reservationId: z.string().min(1) });

@Injectable()
export class ReservationCopyService {
  constructor(private readonly prisma: PrismaService) {}

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.ReservationCreated,
    queue: `g3.billing.${MessageTypes.ReservationCreated}`,
  })
  async handleReservationCreated(payload: unknown): Promise<void> {
    const reservation = parsePayload(reservationCreated, payload);
    const details = {
      holderUserId: reservation.holderUserId,
      total: new Prisma.Decimal(reservation.total),
      expiresAt: new Date(reservation.expiresAt),
    };
    // Never touches the status: the reservation may have ended already.
    await this.prisma.reservationCopy.upsert({
      where: { reservationId: reservation.reservationId },
      create: { reservationId: reservation.reservationId, ...details },
      update: details,
    });
  }

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.ReservationExpired,
    queue: `g3.billing.${MessageTypes.ReservationExpired}`,
  })
  async handleReservationExpired(payload: unknown): Promise<void> {
    await this.end(payload);
  }

  @OnMessage({
    exchange: Exchanges.TICKETING,
    type: MessageTypes.ReservationCancelled,
    queue: `g3.billing.${MessageTypes.ReservationCancelled}`,
  })
  async handleReservationCancelled(payload: unknown): Promise<void> {
    await this.end(payload);
  }

  private async end(payload: unknown): Promise<void> {
    const { reservationId } = parsePayload(reservationEnded, payload);
    // Each message type has its own queue, so this can arrive before
    // ReservationCreated, which then fills in the details.
    await this.prisma.reservationCopy.upsert({
      where: { reservationId },
      create: {
        reservationId,
        holderUserId: '',
        total: 0,
        expiresAt: new Date(),
        status: 'ENDED',
      },
      update: { status: 'ENDED' },
    });
  }
}
