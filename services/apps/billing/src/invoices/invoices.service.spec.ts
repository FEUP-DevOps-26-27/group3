import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { prismaMock, type PrismaMock } from '@app/common/testing/prisma-mock';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { InvoicesService } from './invoices.service';
import { renderPdf } from './pdf';

const INVOICE_ID = '77777777-7777-4777-8777-777777777777';
const ana = { userId: 'ana', roles: [] };

function invoice(overrides: Record<string, unknown> = {}) {
  return {
    invoiceId: INVOICE_ID,
    number: 'INV-2026-000042',
    type: 'INVOICE',
    purpose: 'TICKETS',
    userId: 'ana',
    paymentId: 'p-1',
    refundId: null,
    relatesToId: null,
    billingDetails: {
      name: 'Ana Sousa',
      taxNumber: '123456789',
      address: 'Rua (das) Flores 10',
    },
    total: new Prisma.Decimal('50.00'),
    issuedAt: new Date('2026-12-01T18:05:00Z'),
    ...overrides,
  };
}

describe('renderPdf', () => {
  it('writes a PDF with the text and a valid cross-reference table', () => {
    const pdf = renderPdf('Invoice', [
      'Total: 50.00 EUR',
      'Rua (das) Flores',
      'Ação',
    ]).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('(Total: 50.00 EUR)');
    expect(pdf).toContain('Rua \\(das\\) Flores');
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
  });
});

describe('InvoicesService', () => {
  let prisma: PrismaMock;
  let service: InvoicesService;

  beforeEach(() => {
    prisma = prismaMock();
    service = new InvoicesService(prisma as unknown as PrismaService);
  });

  it('lists my invoices by purpose (FR-32)', async () => {
    prisma.invoice.findMany.mockResolvedValue([invoice()]);
    prisma.invoice.count.mockResolvedValue(1);
    const page = await service.getMyInvoices(ana, {
      page: 1,
      pageSize: 20,
      purpose: 'TICKETS',
    });
    expect(page.items[0]).toMatchObject({
      number: 'INV-2026-000042',
      total: '50.00',
    });
    expect(prisma.invoice.findMany.mock.calls[0][0].where).toEqual({
      userId: 'ana',
      purpose: 'TICKETS',
    });
  });

  it('shows one invoice as JSON', async () => {
    prisma.invoice.findUnique.mockResolvedValue(invoice());
    await expect(service.getInvoice(ana, INVOICE_ID)).resolves.toMatchObject({
      invoiceId: INVOICE_ID,
      currency: 'EUR',
    });
  });

  it('renders a credit note as PDF, naming the invoice it corrects (FR-33)', async () => {
    prisma.invoice.findUnique
      .mockResolvedValueOnce(
        invoice({
          type: 'CREDIT_NOTE',
          number: 'CN-2026-000043',
          relatesToId: 'i-0',
        }),
      )
      .mockResolvedValueOnce({ number: 'INV-2026-000042' });
    const { number, pdf } = await service.getInvoicePdf(ana, INVOICE_ID);
    expect(number).toBe('CN-2026-000043');
    const text = pdf.toString('latin1');
    expect(text).toContain('(Credit note)');
    expect(text).toContain('Corrects invoice: INV-2026-000042');
  });

  it('answers 404 and 403', async () => {
    await expect(service.getInvoice(ana, 'nope')).rejects.toThrow(
      NotFoundException,
    );
    prisma.invoice.findUnique.mockResolvedValue(invoice({ userId: 'bob' }));
    await expect(service.getInvoice(ana, INVOICE_ID)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
