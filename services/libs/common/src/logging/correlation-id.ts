import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Header that carries the correlation id between services and messages. */
export const CORRELATION_ID_HEADER = 'x-correlation-id';

const VALID_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Reuses the caller's correlation id when it looks valid, otherwise
 * creates one, and echoes it in the response so clients can quote it.
 */
export function resolveCorrelationId(
  req: IncomingMessage,
  res: ServerResponse,
): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  const incoming = Array.isArray(header) ? header[0] : header;
  const id = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(CORRELATION_ID_HEADER, id);
  return id;
}
