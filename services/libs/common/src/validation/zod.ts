import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ApiResponseOptions } from '@nestjs/swagger';

type ApiSchemaOptions = Extract<ApiResponseOptions, { schema?: unknown }>;
import { z } from 'zod';

export type SchemaObject = NonNullable<ApiSchemaOptions['schema']>;

export class ZodPipe<T extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<T>
> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException(
        result.error.issues.map(
          (issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`,
        ),
      );
    }
    return result.data;
  }
}

export function openApiSchema(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): SchemaObject {
  const json = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io,
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete json.$schema;
  return json as SchemaObject;
}

export const amountSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/, 'must be an amount like 25.00')
  .meta({ example: '25.00' });

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });
}
