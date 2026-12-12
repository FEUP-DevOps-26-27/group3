import { z } from 'zod';
import { amountSchema, pageOf, pageQuerySchema } from '@app/common';

export const ticketStatusSchema = z.enum([
  'VALID',
  'RETURNED',
  'CANCELLED',
  'EXPIRED',
]);

export const ticketSchema = z.object({
  ticketId: z.uuid(),
  reservationId: z.uuid(),
  status: ticketStatusSchema,
  event: z.object({
    eventId: z.string(),
    title: z.string(),
    startDateTime: z.iso.datetime(),
    endDateTime: z.iso.datetime(),
  }),
  venue: z.object({
    placeId: z.string(),
    name: z.string().nullable(),
    address: z.string().nullable(),
    city: z.string().nullable(),
  }),
  ticketType: z.object({ ticketTypeId: z.uuid(), name: z.string() }),
  price: amountSchema,
  currency: z.literal('EUR'),
});
export type TicketView = z.infer<typeof ticketSchema>;

export const ticketPageSchema = pageOf(ticketSchema);
export type TicketPage = z.infer<typeof ticketPageSchema>;

export const myTicketsQuerySchema = pageQuerySchema.extend({
  status: ticketStatusSchema.optional(),
  eventId: z.string().min(1).optional(),
});
export type MyTicketsQuery = z.infer<typeof myTicketsQuerySchema>;
