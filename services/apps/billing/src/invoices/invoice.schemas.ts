import { z } from 'zod';
import { amountSchema, pageOf, pageQuerySchema } from '@app/common';
import { billingDetailsSchema } from '../payments/payment.schemas';

export const invoiceSchema = z.object({
  invoiceId: z.uuid(),
  number: z.string(),
  type: z.enum(['INVOICE', 'CREDIT_NOTE']),
  purpose: z.enum(['TICKETS', 'VENUE_RENTAL']),
  relatesTo: z.uuid().nullable(),
  paymentId: z.uuid().nullable(),
  refundId: z.uuid().nullable(),
  billingDetails: billingDetailsSchema,
  total: amountSchema,
  currency: z.literal('EUR'),
  issuedAt: z.iso.datetime(),
});
export type InvoiceView = z.infer<typeof invoiceSchema>;

export const invoicePageSchema = pageOf(invoiceSchema);
export type InvoicePage = z.infer<typeof invoicePageSchema>;

const purposeFilter = z
  .string()
  .transform((v) => v.toUpperCase().replace('-', '_'))
  .pipe(z.enum(['TICKETS', 'VENUE_RENTAL']));
const typeFilter = z
  .string()
  .transform((v) => v.toUpperCase().replace('-', '_'))
  .pipe(z.enum(['INVOICE', 'CREDIT_NOTE']));

export const myInvoicesQuerySchema = pageQuerySchema.extend({
  purpose: purposeFilter.optional(),
  type: typeFilter.optional(),
});
export type MyInvoicesQuery = z.infer<typeof myInvoicesQuerySchema>;
