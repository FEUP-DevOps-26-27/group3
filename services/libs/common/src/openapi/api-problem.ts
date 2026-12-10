import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';

export const problemSchema = {
  type: 'object',
  required: ['type', 'title', 'status'],
  properties: {
    type: { type: 'string', example: '/problems/not-enough-tickets' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
    instance: { type: 'string' },
  },
};

export const ApiProblem = (
  status: number,
  description: string,
  ...types: string[]
) =>
  applyDecorators(
    ApiResponse({
      status,
      description: types.length
        ? `${description} (${types.map((t) => `\`${t}\``).join(', ')})`
        : description,
      content: { 'application/problem+json': { schema: problemSchema } },
    }),
  );
