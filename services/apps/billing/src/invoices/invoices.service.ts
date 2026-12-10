import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Caller } from '@app/common';
import type {
  Invoice,
  Payment,
  Prisma,
  Refund,
} from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { isUuid } from '../shared/ids';
import { money } from '../shared/money';
import type { BillingDetails } from '../payments/payment.schemas';
import type {
  InvoicePage,
  InvoiceView,
  MyInvoicesQuery,
} from './invoice.schemas';
import { renderPdf } from './pdf';

async function nextNumber(
  tx: Prisma.TransactionClient,
  prefix: 'INV' | 'CN',
): Promise<string> {
  const [{ n }] = await tx.$queryRaw<
    { n: bigint }[]
  >`SELECT nextval('invoice_number_seq') AS n`;
  return `${prefix}-${new Date().getUTCFullYear()}-${String(n).padStart(6, '0')}`;
}

export async function issueInvoice(
  tx: Prisma.TransactionClient,
  payment: Payment,
): Promise<Invoice> {
  return tx.invoice.create({
    data: {
      number: await nextNumber(tx, 'INV'),
      type: 'INVOICE',
      purpose: payment.purpose,
      userId: payment.userId,
      paymentId: payment.paymentId,
      billingDetails: payment.billingDetails as Prisma.InputJsonValue,
      total: payment.amount,
    },
  });
}

export async function issueCreditNote(
  tx: Prisma.TransactionClient,
  refund: Refund,
  invoice: Invoice,
): Promise<Invoice> {
  return tx.invoice.create({
    data: {
      number: await nextNumber(tx, 'CN'),
      type: 'CREDIT_NOTE',
      purpose: invoice.purpose,
      userId: invoice.userId,
      refundId: refund.refundId,
      relatesToId: invoice.invoiceId,
      billingDetails: invoice.billingDetails as Prisma.InputJsonValue,
      total: refund.amount,
    },
  });
}

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyInvoices(
    caller: Caller,
    query: MyInvoicesQuery,
  ): Promise<InvoicePage> {
    const where: Prisma.InvoiceWhereInput = {
      userId: caller.userId,
      ...(query.purpose && { purpose: query.purpose }),
      ...(query.type && { type: query.type }),
    };
    const [invoices, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return {
      items: invoices.map((i) => this.view(i)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async getInvoice(caller: Caller, invoiceId: string): Promise<InvoiceView> {
    return this.view(await this.findOwn(caller, invoiceId));
  }

  async getInvoicePdf(
    caller: Caller,
    invoiceId: string,
  ): Promise<{ number: string; pdf: Buffer }> {
    const invoice = this.view(await this.findOwn(caller, invoiceId));
    const relatesTo = invoice.relatesTo
      ? await this.prisma.invoice.findUnique({
          where: { invoiceId: invoice.relatesTo },
        })
      : null;
    const details = invoice.billingDetails;
    const lines = [
      `Number: ${invoice.number}`,
      `Issued: ${invoice.issuedAt.slice(0, 10)}`,
      `Purpose: ${invoice.purpose === 'TICKETS' ? 'Tickets' : 'Venue rental'}`,
      ...(relatesTo ? [`Corrects invoice: ${relatesTo.number}`] : []),
      '',
      'Bill to:',
      `  ${details.name}`,
      ...(details.taxNumber ? [`  Tax number: ${details.taxNumber}`] : []),
      `  ${details.address}`,
      '',
      `Total: ${invoice.type === 'CREDIT_NOTE' ? '-' : ''}${invoice.total} ${invoice.currency}`,
      '',
      'Event Management - Tickets and Billing (Group 3)',
    ];
    const title = invoice.type === 'CREDIT_NOTE' ? 'Credit note' : 'Invoice';
    return { number: invoice.number, pdf: renderPdf(title, lines) };
  }

  private async findOwn(caller: Caller, invoiceId: string): Promise<Invoice> {
    const invoice = isUuid(invoiceId)
      ? await this.prisma.invoice.findUnique({ where: { invoiceId } })
      : null;
    if (!invoice) {
      throw new NotFoundException(`Unknown invoice ${invoiceId}`);
    }
    if (invoice.userId !== caller.userId) {
      throw new ForbiddenException('This invoice belongs to another user');
    }
    return invoice;
  }

  private view(invoice: Invoice): InvoiceView {
    return {
      invoiceId: invoice.invoiceId,
      number: invoice.number,
      type: invoice.type,
      purpose: invoice.purpose,
      relatesTo: invoice.relatesToId,
      paymentId: invoice.paymentId,
      refundId: invoice.refundId,
      billingDetails: invoice.billingDetails as BillingDetails,
      total: money(invoice.total),
      currency: 'EUR',
      issuedAt: invoice.issuedAt.toISOString(),
    };
  }
}
