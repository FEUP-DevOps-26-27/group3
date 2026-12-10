import { z } from 'zod';
import { amountSchema } from '@app/common';

export const createReservationSchema = z.object({
  eventId: z.string().min(1),
  items: z
    .array(
      z.object({
        ticketTypeId: z.uuid(),
        quantity: z.number().int().positive().max(50),
      }),
    )
    .min(1)
    .refine(
      (items) =>
        new Set(items.map((i) => i.ticketTypeId)).size === items.length,
      'each ticket type may appear once',
    ),
});
export type CreateReservation = z.infer<typeof createReservationSchema>;

export const reservationSchema = z.object({
  reservationId: z.uuid(),
  eventId: z.string(),
  status: z.enum(['HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED']),
  expiresAt: z.iso.datetime(),
  items: z.array(
    z.object({
      ticketTypeId: z.uuid(),
      quantity: z.number().int(),
      unitPrice: amountSchema,
    }),
  ),
  total: amountSchema,
  currency: z.literal('EUR'),
  ticketIds: z.array(z.uuid()),
});
export type ReservationView = z.infer<typeof reservationSchema>;
