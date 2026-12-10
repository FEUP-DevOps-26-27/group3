import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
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
  type CreateReservation,
  createReservationSchema,
  type ReservationView,
  reservationSchema,
} from './reservation.schemas';
import { ReservationsService } from './reservations.service';

@ApiTags('Reservations')
@Controller('ticketing/reservations')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post()
  @Access()
  @ApiOperation({
    summary:
      'Holds tickets for 10 minutes while the attendee pays (FR-3 to FR-7)',
  })
  @ApiBody({ schema: openApiSchema(createReservationSchema, 'input') })
  @ApiCreatedResponse({ schema: openApiSchema(reservationSchema) })
  @ApiProblem(400, 'Invalid body')
  @ApiProblem(
    409,
    'The tickets cannot be held',
    '/problems/not-enough-tickets',
    '/problems/sales-not-open',
  )
  @ApiProblem(422, 'Unknown event or ticket type', '/problems/unknown-event')
  createReservation(
    @CurrentCaller() caller: Caller,
    @Body(new ZodPipe(createReservationSchema)) body: CreateReservation,
    @RequestCorrelationId() correlationId?: string,
  ): Promise<ReservationView> {
    return this.reservations.createReservation(caller, body, correlationId);
  }

  @Get(':reservationId')
  @Access()
  @ApiOperation({
    summary: 'A reservation; poll it until CONFIRMED to get the ticket ids',
  })
  @ApiOkResponse({ schema: openApiSchema(reservationSchema) })
  @ApiProblem(403, 'The reservation belongs to another user')
  @ApiProblem(404, 'Unknown reservation')
  getReservation(
    @CurrentCaller() caller: Caller,
    @Param('reservationId') reservationId: string,
  ): Promise<ReservationView> {
    return this.reservations.getReservation(caller, reservationId);
  }

  @Delete(':reservationId')
  @HttpCode(204)
  @Access()
  @ApiOperation({
    summary: 'Cancels a held reservation and gives its tickets back',
  })
  @ApiNoContentResponse({ description: 'Cancelled' })
  @ApiProblem(403, 'The reservation belongs to another user')
  @ApiProblem(404, 'Unknown reservation')
  @ApiProblem(409, 'Not held any more', '/problems/reservation-not-held')
  async cancelReservation(
    @CurrentCaller() caller: Caller,
    @Param('reservationId') reservationId: string,
    @RequestCorrelationId() correlationId?: string,
  ): Promise<void> {
    await this.reservations.cancelReservation(
      caller,
      reservationId,
      correlationId,
    );
  }
}
