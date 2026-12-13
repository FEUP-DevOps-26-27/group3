import { withRetry } from './retry';

describe('withRetry', () => {
  const sleep = jest.fn().mockResolvedValue(undefined);
  beforeEach(() => sleep.mockClear());

  it('returns at once when the call succeeds', async () => {
    const call = jest.fn().mockResolvedValue('ok');
    await expect(withRetry(call, { sleep })).resolves.toBe('ok');
    expect(call).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries a failing call with growing waits', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(new Error('1'))
      .mockRejectedValueOnce(new Error('2'))
      .mockResolvedValue('ok');
    await expect(withRetry(call, { sleep, baseDelayMs: 100 })).resolves.toBe(
      'ok',
    );
    expect(call).toHaveBeenCalledTimes(3);
    const [first, second] = sleep.mock.calls.map(([ms]) => ms as number);
    expect(first).toBeGreaterThanOrEqual(50);
    expect(first).toBeLessThanOrEqual(100);
    expect(second).toBeGreaterThanOrEqual(100);
    expect(second).toBeLessThanOrEqual(200);
  });

  it('gives up after the last attempt', async () => {
    const call = jest.fn().mockRejectedValue(new Error('down'));
    await expect(withRetry(call, { sleep, attempts: 3 })).rejects.toThrow(
      'down',
    );
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('does not retry an error that will not pass', async () => {
    const call = jest.fn().mockRejectedValue(new Error('bad request'));
    await expect(
      withRetry(call, { sleep, isRetryable: () => false }),
    ).rejects.toThrow('bad request');
    expect(call).toHaveBeenCalledTimes(1);
  });
});
