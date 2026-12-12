import { z } from 'zod';
import { amountSchema } from '@app/common';

export const idempotencyKeySchema = z
  .string({ error: 'the Idempotency-Key header is required' })
  .trim()
  .min(1, 'the Idempotency-Key header is required')
  .max(200);

export const billingDetailsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  taxNumber: z.string().trim().min(1).max(50).optional(),
  address: z.string().trim().min(1).max(500),
});
export type BillingDetails = z.infer<typeof billingDetailsSchema>;

export const authorisePaymentSchema = z.object({
  reservationId: z.string().min(1),
  paymentToken: z.string().min(1).max(500),
  billingDetails: billingDetailsSchema,
});
export type AuthorisePayment = z.infer<typeof authorisePaymentSchema>;

export const payVenueChargeSchema = z.object({
  paymentToken: z.string().min(1).max(500),
  billingDetails: billingDetailsSchema,
});
export type PayVenueCharge = z.infer<typeof payVenueChargeSchema>;

export const paymentSchema = z.object({
  paymentId: z.uuid(),
  purpose: z.enum(['TICKETS', 'VENUE_RENTAL']),
  reservationId: z.string().nullable(),
  chargeId: z.uuid().nullable(),
  status: z.enum(['AUTHORISED', 'CAPTURED', 'RELEASED', 'FAILED']),
  amount: amountSchema,
  amountRefunded: amountSchema,
  currency: z.literal('EUR'),
  invoiceId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type PaymentView = z.infer<typeof paymentSchema>;
