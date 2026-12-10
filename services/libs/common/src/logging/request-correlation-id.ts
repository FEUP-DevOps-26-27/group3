import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';

export const RequestCorrelationId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const id = context
      .switchToHttp()
      .getRequest<IncomingMessage & { id?: unknown }>().id;
    return typeof id === 'string' ? id : undefined;
  },
);
