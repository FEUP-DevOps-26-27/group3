/**
 * A dependency the service needs in order to serve requests, such as its
 * database or the message broker. Each one is checked by GET /health/ready.
 */
export interface ReadinessCheck {
  /** Name shown in the readiness report, e.g., `database` */
  readonly name: string;
  /** Resolves to true when the dependency is reachable. Must not throw */
  isReady(): Promise<boolean>;
  /**
   * False for a dependency the service can work without for a while: it is
   * reported, but does not make the service unready. Default true.
   */
  readonly critical?: boolean;
}

/** Token under which HealthModule provides the list of checks */
export const READINESS_CHECKS = Symbol('READINESS_CHECKS');
