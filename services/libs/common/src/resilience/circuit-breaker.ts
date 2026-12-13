export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

/** Thrown instead of calling while the circuit is open. */
export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`Circuit ${name} is open`);
  }
}

export interface CircuitBreakerOptions {
  /** Failures in a row that open the circuit. Default 5 */
  failureThreshold?: number;
  /** How long it stays open before one trial call. Default 30 s */
  openMs?: number;
  /** Told of every change of state, e.g. to log it */
  onStateChange?: (state: CircuitState, name: string) => void;
  /** The clock; replaced in tests */
  now?: () => number;
}

/**
 * Circuit breaker: after `failureThreshold` failures in a row the circuit
 * opens and calls fail at once, without waiting on a dependency that is
 * down. After `openMs` one trial call goes through (half-open): if it
 * succeeds the circuit closes, otherwise it opens again.
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private trialRunning = false;
  private readonly failureThreshold: number;
  private readonly openMs: number;
  private readonly now: () => number;

  constructor(
    readonly name: string,
    private readonly options: CircuitBreakerOptions = {},
  ) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.openMs = options.openMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  get currentState(): CircuitState {
    return this.state;
  }

  async call<T>(action: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (this.now() - this.openedAt < this.openMs) {
        throw new CircuitOpenError(this.name);
      }
      this.moveTo('HALF_OPEN');
    }
    if (this.state === 'HALF_OPEN') {
      if (this.trialRunning) {
        throw new CircuitOpenError(this.name);
      }
      this.trialRunning = true;
    }
    try {
      const result = await action();
      this.failures = 0;
      if (this.state !== 'CLOSED') {
        this.moveTo('CLOSED');
      }
      return result;
    } catch (error) {
      this.failures++;
      if (
        this.state === 'HALF_OPEN' ||
        this.failures >= this.failureThreshold
      ) {
        this.openedAt = this.now();
        this.moveTo('OPEN');
      }
      throw error;
    } finally {
      this.trialRunning = false;
    }
  }

  private moveTo(state: CircuitState): void {
    this.state = state;
    this.options.onStateChange?.(state, this.name);
  }
}
