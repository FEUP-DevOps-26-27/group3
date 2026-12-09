export interface MessagingOptions {
  /** Exchange the service publishes on, e.g. `ticketing.events` */
  exchange: string;
  /** The service's own queue, read by all its instances, e.g. `ticketing` */
  queue: string;
  /** Deliveries of a failing message before it is dead-lettered. Default 3 */
  maxAttempts?: number;
  /** Unacknowledged messages one instance may hold at once. Default 10 */
  prefetch?: number;
}

export const MESSAGING_OPTIONS = Symbol('MESSAGING_OPTIONS');
