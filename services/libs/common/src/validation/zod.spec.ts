import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { amountSchema, openApiSchema, pageQuerySchema, ZodPipe } from './zod';

describe('ZodPipe', () => {
  const pipe = new ZodPipe(z.object({ quantity: z.number().int().positive() }));

  it('returns the parsed value', () => {
    expect(pipe.transform({ quantity: 2 })).toEqual({ quantity: 2 });
  });

  it('refuses an invalid value with 400 and the path of each problem', () => {
    try {
      pipe.transform({ quantity: -1 });
      fail('expected an error');
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as {
        message: string[];
      };
      expect(body.message[0]).toMatch(/^quantity: /);
    }
  });
});

describe('openApiSchema', () => {
  it('gives an OpenAPI schema without $schema', () => {
    const schema = openApiSchema(
      z.object({ name: z.string() }),
      'input',
    ) as Record<string, unknown>;
    expect(schema.$schema).toBeUndefined();
    expect(schema).toMatchObject({ type: 'object', required: ['name'] });
  });
});

describe('amountSchema', () => {
  it.each(['0.00', '25.00', '1200.50'])('accepts %s', (v) => {
    expect(amountSchema.safeParse(v).success).toBe(true);
  });
  it.each(['25', '25.0', '-1.00', '01.00'])('refuses %s', (v) => {
    expect(amountSchema.safeParse(v).success).toBe(false);
  });
});

describe('pageQuerySchema', () => {
  it('defaults to the first page of 20', () => {
    expect(pageQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });
  it('reads numbers from the query string', () => {
    expect(pageQuerySchema.parse({ page: '2', pageSize: '5' })).toEqual({
      page: 2,
      pageSize: 5,
    });
  });
  it('accepts a pageSize of 100', () => {
    expect(pageQuerySchema.safeParse({ pageSize: '100' }).success).toBe(true);
  });
  it('refuses a pageSize over 100', () => {
    expect(pageQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
  });
});
