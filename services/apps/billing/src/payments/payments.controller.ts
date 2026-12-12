import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiHeader,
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
  type AuthorisePayment,
  authorisePaymentSchema,
  idempotencyKeySchema,
  paymentSchema,
  type PaymentView,
} from './payment.schemas';
import { PaymentsService } from './payments.service';

export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const result = idempotencyKeySchema.safeParse(
      context.switchToHttp().getRequest<Request>().headers['idempotency-key'],
    );
    if (!result.success) {
      throw new BadRequestException(result.error.issues[0].message);
    }
    return result.data;
  },
);

export const IdempotencyKeyHeader = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Chosen by the client; a retry with the same key returns the first result (FR-11)',
  });

// TODO: Group 4's gateway routes `/payments/*` to us, not
// `/billing/payments/*`. Align with them.
@ApiTags('Payments')
@Controller('billing/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @HttpCode(202)
  @Access()
  @IdempotencyKeyHeader()
  @ApiOperation({
    summary:
      'Pays for a reservation: authorises the total; tickets follow asynchronously',
    description:
      'Answers once the amount is authorised. Poll `GET /ticketing/reservations/{id}` until it is CONFIRMED. With the fake provider, a token starting with `tok_decline` is declined.',
  })
  @ApiBody({ schema: openApiSchema(authorisePaymentSchema, 'input') })
  @ApiAcceptedResponse({ schema: openApiSchema(paymentSchema) })
  @ApiProblem(400, 'Invalid body or missing Idempotency-Key')
  @ApiProblem(
    402,
    'The provider declined the card',
    '/problems/payment-declined',
  )
  @ApiProblem(403, 'The reservation belongs to another user')
  @ApiProblem(
    409,
    'The reservation cannot be paid',
    '/problems/reservation-not-held',
    '/problems/reservation-already-paid',
  )
  @ApiProblem(422, 'Unknown reservation', '/problems/unknown-reservation')
  authorisePayment(
    @CurrentCaller() caller: Caller,
    @IdempotencyKey() idempotencyKey: string,
    @Body(new ZodPipe(authorisePaymentSchema)) body: AuthorisePayment,
    @RequestCorrelationId() correlationId?: string,
  ): Promise<PaymentView> {
    return this.payments.authorisePayment(
      caller,
      idempotencyKey,
      body,
      correlationId,
    );
  }

  @Get(':paymentId')
  @Access()
  @ApiOperation({
    summary: 'A payment, with the amount refunded and its invoice',
  })
  @ApiOkResponse({ schema: openApiSchema(paymentSchema) })
  @ApiProblem(403, 'The payment belongs to another user')
  @ApiProblem(404, 'Unknown payment')
  getPayment(
    @CurrentCaller() caller: Caller,
    @Param('paymentId') paymentId: string,
  ): Promise<PaymentView> {
    return this.payments.getPayment(caller, paymentId);
  }
}
