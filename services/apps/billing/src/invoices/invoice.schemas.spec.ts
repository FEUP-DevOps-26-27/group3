import { myInvoicesQuerySchema } from './invoice.schemas';

describe('myInvoicesQuerySchema', () => {
  it('accepts the filters in the forms the report uses', () => {
    expect(
      myInvoicesQuerySchema.parse({ purpose: 'tickets', type: 'credit-note' }),
    ).toMatchObject({
      purpose: 'TICKETS',
      type: 'CREDIT_NOTE',
    });
    expect(
      myInvoicesQuerySchema.parse({ purpose: 'venue-rental' }).purpose,
    ).toBe('VENUE_RENTAL');
  });

  it('refuses an unknown purpose', () => {
    expect(myInvoicesQuerySchema.safeParse({ purpose: 'food' }).success).toBe(
      false,
    );
  });
});
