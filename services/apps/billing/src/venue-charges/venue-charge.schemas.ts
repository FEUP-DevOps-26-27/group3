import { z } from 'zod';
import { amountSchema, pageOf, pageQuerySchema } from '@app/common';

export const venueChargeStatusSchema = z.enum([
  'PENDING',
  'PAID',
  'CANCELLED',
  'EXPIRED',
  'REPLACED',
]);

export const venueChargeSchema = z.object({
  chargeId: z.uuid(),
  bookingId: z.string(),
  eventId: z.string(),
  lastDay: z.iso.date(),
  amount: amountSchema,
  credit: amountSchema,
  amountDue: amountSchema,
  status: venueChargeStatusSchema,
  replacesChargeId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type VenueChargeView = z.infer<typeof venueChargeSchema>;

export const venueChargePageSchema = pageOf(venueChargeSchema);
export type VenueChargePage = z.infer<typeof venueChargePageSchema>;

export const myVenueChargesQuerySchema = pageQuerySchema.extend({
  status: venueChargeStatusSchema.optional(),
  eventId: z.string().min(1).optional(),
});
export type MyVenueChargesQuery = z.infer<typeof myVenueChargesQuerySchema>;
