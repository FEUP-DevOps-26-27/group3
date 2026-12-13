export interface RetryOptions {
  /** Calls in all, the first one included. Default 3 */
  attempts?: number;
  /** Wait before the first retry; doubled before each next one. Default 200 ms */
  baseDelayMs?: number;
  /** Retry only errors for which this is true. Default: every error */
  isRetryable?: (error: unknown) => boolean;
  /** Waits; replaced in tests */
  sleep?: (ms: number) => Promise<void>;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Retry with exponential backoff and jitter: a failed call is tried again
 * after about 200 ms, then 400 ms..., each wait randomised by up to half so
 * that clients that failed together do not retry together.
 */
export async function withRetry<T>(
  call: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 200,
    isRetryable = () => true,
    sleep: wait = sleep,
  } = options;
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) {
        throw error;
      }
      const delay = baseDelayMs * 2 ** (attempt - 1);
      await wait(delay / 2 + Math.random() * (delay / 2));
    }
  }
}
