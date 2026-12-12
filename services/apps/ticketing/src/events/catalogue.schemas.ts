import { z } from 'zod';
import { amountSchema } from '@app/common';

export const salesStatusSchema = z.enum([
  'NOT_OPEN',
  'OPEN',
  'CANCELLED',
  'COMPLETED',
]);

export const availabilitySchema = z.object({
  eventId: z.string(),
  title: z.string(),
  salesStatus: salesStatusSchema,
  startDateTime: z.iso.datetime(),
  ticketTypes: z.array(
    z.object({
      ticketTypeId: z.uuid(),
      name: z.string(),
      price: amountSchema,
      available: z.number().int(),
    }),
  ),
  currency: z.literal('EUR'),
});
export type Availability = z.infer<typeof availabilitySchema>;

export const salesSchema = z.object({
  eventId: z.string(),
  salesStatus: salesStatusSchema,
  maxTickets: z.number().int(),
  taken: z.number().int(),
  ticketTypes: z.array(
    z.object({
      ticketTypeId: z.uuid(),
      name: z.string(),
      price: amountSchema,
      quantity: z.number().int(),
      sold: z.number().int(),
      returned: z.number().int(),
      held: z.number().int(),
      available: z.number().int(),
    }),
  ),
});
export type Sales = z.infer<typeof salesSchema>;

export const setTicketTypesSchema = z.object({
  ticketTypes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        price: amountSchema,
        quantity: z.number().int().positive(),
      }),
    )
    .refine(
      (types) => new Set(types.map((t) => t.name)).size === types.length,
      'ticket type names must be unique',
    ),
});
export type SetTicketTypes = z.infer<typeof setTicketTypesSchema>;
