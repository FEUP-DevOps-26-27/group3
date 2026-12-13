import { CircuitBreaker, CircuitOpenError } from './circuit-breaker';

describe('CircuitBreaker', () => {
  let now = 0;
  const states: string[] = [];
  const breaker = () =>
    new CircuitBreaker('places', {
      failureThreshold: 2,
      openMs: 1000,
      now: () => now,
      onStateChange: (state) => states.push(state),
    });
  const fail = () => Promise.reject(new Error('down'));
  const succeed = () => Promise.resolve('ok');

  beforeEach(() => {
    now = 0;
    states.length = 0;
  });

  it('opens after failures in a row, then fails fast', async () => {
    const b = breaker();
    await expect(b.call(fail)).rejects.toThrow('down');
    await expect(b.call(fail)).rejects.toThrow('down');
    expect(b.currentState).toBe('OPEN');
    const action = jest.fn(succeed);
    await expect(b.call(action)).rejects.toThrow(CircuitOpenError);
    expect(action).not.toHaveBeenCalled();
  });

  it('a success resets the count of failures', async () => {
    const b = breaker();
    await expect(b.call(fail)).rejects.toThrow();
    await b.call(succeed);
    await expect(b.call(fail)).rejects.toThrow();
    expect(b.currentState).toBe('CLOSED');
  });

  it('closes again when the trial call succeeds', async () => {
    const b = breaker();
    await expect(b.call(fail)).rejects.toThrow();
    await expect(b.call(fail)).rejects.toThrow();
    now = 1000;
    await expect(b.call(succeed)).resolves.toBe('ok');
    expect(states).toEqual(['OPEN', 'HALF_OPEN', 'CLOSED']);
  });

  it('opens again when the trial call fails', async () => {
    const b = breaker();
    await expect(b.call(fail)).rejects.toThrow();
    await expect(b.call(fail)).rejects.toThrow();
    now = 1000;
    await expect(b.call(fail)).rejects.toThrow('down');
    expect(b.currentState).toBe('OPEN');
    await expect(b.call(succeed)).rejects.toThrow(CircuitOpenError);
  });
});
