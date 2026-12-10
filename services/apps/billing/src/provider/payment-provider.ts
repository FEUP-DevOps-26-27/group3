import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export interface ProviderDecision {
  approved: boolean;
  reference?: string;
  reason?: string;
}

export abstract class PaymentProvider {
  abstract authorise(
    token: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<ProviderDecision>;
  abstract capture(reference: string, amount: string): Promise<void>;
  abstract release(reference: string): Promise<void>;
  abstract charge(
    token: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<ProviderDecision>;
  abstract refund(
    reference: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<string>;
}

export const DECLINED_TOKEN_PREFIX = 'tok_decline';

// TODO: replace with a real provider (e.g. Stripe in test mode). For now every
// token is approved except those starting with `tok_decline`.
@Injectable()
export class FakePaymentProvider extends PaymentProvider {
  private readonly logger = new Logger('PaymentProvider');

  authorise(
    token: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<ProviderDecision> {
    return Promise.resolve(
      this.decide('authorise', token, amount, idempotencyKey),
    );
  }

  capture(reference: string, amount: string): Promise<void> {
    this.logger.log({ reference, amount, msg: 'Captured' });
    return Promise.resolve();
  }

  release(reference: string): Promise<void> {
    this.logger.log({ reference, msg: 'Released' });
    return Promise.resolve();
  }

  charge(
    token: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<ProviderDecision> {
    return Promise.resolve(
      this.decide('charge', token, amount, idempotencyKey),
    );
  }

  refund(
    reference: string,
    amount: string,
    idempotencyKey: string,
  ): Promise<string> {
    this.logger.log({ reference, amount, idempotencyKey, msg: 'Refunded' });
    return Promise.resolve(`fake_re_${idempotencyKey}`);
  }

  private decide(
    kind: string,
    token: string,
    amount: string,
    key: string,
  ): ProviderDecision {
    const decision: ProviderDecision = token.startsWith(DECLINED_TOKEN_PREFIX)
      ? { approved: false, reason: 'Card declined' }
      : { approved: true, reference: `fake_${kind}_${randomUUID()}` };
    this.logger.log({
      kind,
      amount,
      idempotencyKey: key,
      approved: decision.approved,
      msg: `Provider ${kind}`,
    });
    return decision;
  }
}
