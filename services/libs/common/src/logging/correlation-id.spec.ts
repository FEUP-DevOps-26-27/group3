import type { IncomingMessage, ServerResponse } from 'node:http';
import { CORRELATION_ID_HEADER, resolveCorrelationId } from './correlation-id';

function call(header?: string) {
  const req = { headers: header ? { [CORRELATION_ID_HEADER]: header } : {} };
  const setHeader = jest.fn();
  const id = resolveCorrelationId(
    req as unknown as IncomingMessage,
    { setHeader } as unknown as ServerResponse,
  );
  return { id, setHeader };
}

describe('resolveCorrelationId', () => {
  it("reuses the caller's id and echoes it", () => {
    const { id, setHeader } = call('order-42');
    expect(id).toBe('order-42');
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'order-42');
  });

  it('creates an id when there is none', () => {
    expect(call().id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('replaces a id that could inject text into the logs', () => {
    expect(call('bad id\nwith new line').id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
