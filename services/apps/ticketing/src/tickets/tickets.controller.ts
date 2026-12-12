import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  Access,
  ApiProblem,
  type Caller,
  CurrentCaller,
  openApiSchema,
  RequestCorrelationId,
  ZodPipe,
} from '@app/common';
import {
  type MyTicketsQuery,
  myTicketsQuerySchema,
  type TicketPage,
  ticketPageSchema,
  ticketSchema,
  type TicketView,
} from './ticket.schemas';
import { TicketsService } from './tickets.service';

@ApiTags('Tickets')
@Controller('ticketing/tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get('me')
  @Access()
  @ApiOperation({ summary: "The caller's tickets, most recent event first" })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['VALID', 'RETURNED', 'CANCELLED', 'EXPIRED'],
  })
  @ApiQuery({ name: 'eventId', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiOkResponse({ schema: openApiSchema(ticketPageSchema) })
  @ApiProblem(400, 'Invalid query')
  getMyTickets(
    @CurrentCaller() caller: Caller,
    @Query(new ZodPipe(myTicketsQuerySchema)) query: MyTicketsQuery,
  ): Promise<TicketPage> {
    return this.tickets.getMyTickets(caller, query);
  }

  @Get(':ticketId')
  @Access()
  @ApiOperation({ summary: 'A ticket, with its event and venue (FR-14)' })
  @ApiOkResponse({ schema: openApiSchema(ticketSchema) })
  @ApiProblem(403, 'The ticket belongs to another user')
  @ApiProblem(404, 'Unknown ticket')
  getTicket(
    @CurrentCaller() caller: Caller,
    @Param('ticketId') ticketId: string,
  ): Promise<TicketView> {
    return this.tickets.getTicket(caller, ticketId);
  }

  @Post(':ticketId/return')
  @HttpCode(202)
  @Access()
  @ApiOperation({
    summary:
      'Returns a ticket; Billing refunds its price shortly after (FR-16 to FR-19)',
  })
  @ApiAcceptedResponse({ schema: openApiSchema(ticketSchema) })
  @ApiProblem(403, 'The ticket belongs to another user')
  @ApiProblem(404, 'Unknown ticket')
  @ApiProblem(
    409,
    'The ticket cannot be returned',
    '/problems/ticket-not-valid',
    '/problems/refund-window-closed',
  )
  returnTicket(
    @CurrentCaller() caller: Caller,
    @Param('ticketId') ticketId: string,
    @RequestCorrelationId() correlationId?: string,
  ): Promise<TicketView> {
    return this.tickets.returnTicket(caller, ticketId, correlationId);
  }
}
