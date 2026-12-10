import { z } from 'zod';
import { parsePayload } from './contracts';
import { InvalidMessageError } from './messages';

describe('parsePayload', () => {
  const schema = z.object({ eventId: z.string() });

  it('returns a payload that fits', () => {
    expect(parsePayload(schema, { eventId: 'e-1', extra: true })).toEqual({
      eventId: 'e-1',
    });
  });

  it('refuses one that does not, so it is dead-lettered', () => {
    expect(() => parsePayload(schema, { eventId: 1 })).toThrow(
      InvalidMessageError,
    );
  });
});
