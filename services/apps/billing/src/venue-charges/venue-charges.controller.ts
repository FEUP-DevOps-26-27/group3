import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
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
  paymentSchema,
  type PaymentView,
  type PayVenueCharge,
  payVenueChargeSchema,
} from '../payments/payment.schemas';
import {
  IdempotencyKey,
  IdempotencyKeyHeader,
} from '../payments/payments.controller';
import {
  type MyVenueChargesQuery,
  myVenueChargesQuerySchema,
  type VenueChargePage,
  venueChargePageSchema,
} from './venue-charge.schemas';
import { VenueChargesService } from './venue-charges.service';

export const PROMOTER_ROLE = 'promoter';
export const ADMIN_ROLE = 'admin';

@ApiTags('Venue charges')
@Controller('venue-charges')
export class VenueChargesController {
  constructor(private readonly charges: VenueChargesService) {}

  @Get()
  @Access({ roles: [PROMOTER_ROLE, ADMIN_ROLE] })
  @ApiOperation({
    summary: 'Venue charges, newest first',
    description: 'A promoter sees their own charges; an admin sees all.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'REPLACED'],
  })
  @ApiQuery({ name: 'eventId', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiOkResponse({ schema: openApiSchema(venueChargePageSchema) })
  @ApiProblem(400, 'Invalid query')
  @ApiProblem(403, 'Neither a promoter nor an admin')
  getVenueCharges(
    @CurrentCaller() caller: Caller,
    @Query(new ZodPipe(myVenueChargesQuerySchema)) query: MyVenueChargesQuery,
  ): Promise<VenueChargePage> {
    return this.charges.getVenueCharges(caller, query);
  }

  @Post(':chargeId/payments')
  @Access({ roles: [PROMOTER_ROLE] })
  @IdempotencyKeyHeader()
  @ApiOperation({
    summary:
      'Pays a venue charge at once, issues its invoice and tells Events (FR-24)',
  })
  @ApiBody({ schema: openApiSchema(payVenueChargeSchema, 'input') })
  @ApiCreatedResponse({ schema: openApiSchema(paymentSchema) })
  @ApiProblem(400, 'Invalid body or missing Idempotency-Key')
  @ApiProblem(
    402,
    'The provider declined the card',
    '/problems/payment-declined',
  )
  @ApiProblem(403, 'Not a promoter, or not the owner of the charge')
  @ApiProblem(404, 'Unknown venue charge')
  @ApiProblem(
    409,
    'The charge cannot be paid',
    '/problems/charge-already-paid',
    '/problems/charge-cancelled',
    '/problems/charge-expired',
  )
  payVenueCharge(
    @CurrentCaller() caller: Caller,
    @Param('chargeId') chargeId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodPipe(payVenueChargeSchema)) body: PayVenueCharge,
    @RequestCorrelationId() correlationId?: string,
  ): Promise<PaymentView> {
    return this.charges.payVenueCharge(
      caller,
      chargeId,
      idempotencyKey,
      body,
      correlationId,
    );
  }
}
