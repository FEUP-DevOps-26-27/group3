import { Controller, Get, Headers, Param, Query, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  Access,
  ApiProblem,
  type Caller,
  CurrentCaller,
  openApiSchema,
  ZodPipe,
} from '@app/common';
import {
  type InvoicePage,
  invoicePageSchema,
  invoiceSchema,
  type InvoiceView,
  type MyInvoicesQuery,
  myInvoicesQuerySchema,
} from './invoice.schemas';
import { InvoicesService } from './invoices.service';

// TODO: Group 4's gateway routes `/invoices/*` to us, not
// `/billing/invoices/*`. Align with them.
@ApiTags('Invoices')
@Controller('billing/invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('me')
  @Access()
  @ApiOperation({
    summary: "The caller's invoices and credit notes, newest first (FR-32)",
  })
  @ApiQuery({
    name: 'purpose',
    required: false,
    enum: ['tickets', 'venue-rental'],
  })
  @ApiQuery({ name: 'type', required: false, enum: ['invoice', 'credit-note'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiOkResponse({ schema: openApiSchema(invoicePageSchema) })
  @ApiProblem(400, 'Invalid query')
  getMyInvoices(
    @CurrentCaller() caller: Caller,
    @Query(new ZodPipe(myInvoicesQuerySchema)) query: MyInvoicesQuery,
  ): Promise<InvoicePage> {
    return this.invoices.getMyInvoices(caller, query);
  }

  @Get(':invoiceId')
  @Access()
  @ApiOperation({
    summary:
      'An invoice or credit note, as JSON or, with `Accept: application/pdf`, as a PDF (FR-33)',
  })
  @ApiProduces('application/json', 'application/pdf')
  @ApiOkResponse({
    content: {
      'application/json': { schema: openApiSchema(invoiceSchema) },
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiProblem(403, 'The invoice belongs to another user')
  @ApiProblem(404, 'Unknown invoice')
  async getInvoice(
    @CurrentCaller() caller: Caller,
    @Param('invoiceId') invoiceId: string,
    @Headers('accept') accept: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InvoiceView | Buffer> {
    if (accept?.includes('application/pdf')) {
      const { number, pdf } = await this.invoices.getInvoicePdf(
        caller,
        invoiceId,
      );
      res.type('application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${number}.pdf"`);
      return pdf;
    }
    return this.invoices.getInvoice(caller, invoiceId);
  }
}
