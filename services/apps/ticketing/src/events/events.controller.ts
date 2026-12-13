import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Access,
  ApiProblem,
  type Caller,
  CurrentCaller,
  openApiSchema,
  ZodPipe,
} from '@app/common';
import {
  type Availability,
  availabilitySchema,
  type Sales,
  salesSchema,
  type SetTicketTypes,
  setTicketTypesSchema,
} from './catalogue.schemas';
import {
  CatalogueService,
  EVENTS_SERVICE,
  PROMOTER_ROLE,
} from './catalogue.service';

@ApiTags('Events')
@Controller('ticketing/events/:eventId')
export class EventsController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('availability')
  @Access()
  @ApiOperation({
    summary: 'Tickets available for each ticket type of an event (FR-1)',
  })
  @ApiOkResponse({ schema: openApiSchema(availabilitySchema) })
  @ApiProblem(404, 'Unknown event')
  getAvailability(@Param('eventId') eventId: string): Promise<Availability> {
    return this.catalogue.getAvailability(eventId);
  }

  @Get('sales')
  @Access({ roles: [PROMOTER_ROLE], services: [EVENTS_SERVICE] })
  @ApiOperation({
    summary:
      "An event's sales per ticket type, and its tickets taken (FR-22, FR-31)",
    description:
      'For the promoter who owns the event, and for the Events service (Group 2) on the internal listener, before it changes the place or size of an event.',
  })
  @ApiOkResponse({ schema: openApiSchema(salesSchema) })
  @ApiProblem(403, 'Not the promoter of the event')
  @ApiProblem(404, 'Unknown event')
  getEventSales(
    @CurrentCaller() caller: Caller,
    @Param('eventId') eventId: string,
  ): Promise<Sales> {
    return this.catalogue.getEventSales(caller, eventId);
  }

  @Put('ticket-types')
  @Access({ roles: [PROMOTER_ROLE] })
  @ApiOperation({
    summary: "Sets an event's ticket types and prices (FR-29, FR-30)",
    description:
      'Types are matched by name: a new name adds a type and a missing one removes it. Sales open once the event has a type.',
  })
  @ApiBody({ schema: openApiSchema(setTicketTypesSchema, 'input') })
  @ApiOkResponse({ schema: openApiSchema(salesSchema) })
  @ApiProblem(400, 'Invalid body')
  @ApiProblem(403, 'Not a promoter, or not the promoter of the event')
  @ApiProblem(404, 'Unknown event')
  @ApiProblem(
    409,
    'The types clash with the event or its sales',
    '/problems/over-max-tickets',
    '/problems/ticket-type-in-use',
    '/problems/sales-not-open',
  )
  setTicketTypes(
    @CurrentCaller() caller: Caller,
    @Param('eventId') eventId: string,
    @Body(new ZodPipe(setTicketTypesSchema)) body: SetTicketTypes,
  ): Promise<Sales> {
    return this.catalogue.setTicketTypes(caller, eventId, body);
  }
}
