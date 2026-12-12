import { Logger } from '@nestjs/common';
import { FakePaymentProvider } from './payment-provider';

describe('FakePaymentProvider', () => {
  const provider = new FakePaymentProvider();
  beforeAll(() => Logger.overrideLogger(false));

  it('approves a token and gives a reference', async () => {
    const decision = await provider.authorise('tok_ok', '50.00', 'k-1');
    expect(decision.approved).toBe(true);
    expect(decision.reference).toMatch(/^fake_authorise_/);
    await expect(
      provider.charge('tok_ok', '10.00', 'k-2'),
    ).resolves.toMatchObject({ approved: true });
  });

  it('declines tokens starting with tok_decline', async () => {
    await expect(
      provider.authorise('tok_decline_insufficient', '50.00', 'k-3'),
    ).resolves.toEqual({
      approved: false,
      reason: 'Card declined',
    });
  });

  it('captures, releases and refunds', async () => {
    await expect(provider.capture('ref', '1.00')).resolves.toBeUndefined();
    await expect(provider.release('ref')).resolves.toBeUndefined();
    await expect(provider.refund('ref', '1.00', 'refund-t-1')).resolves.toBe(
      'fake_re_refund-t-1',
    );
  });
});
