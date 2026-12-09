import { HttpException } from '@nestjs/common';

export interface ProblemInit {
  /** Path under /problems/, for example `/problems/not-enough-tickets`. */
  type: string;
  title: string;
  status: number;
  detail?: string;
  extensions?: Record<string, unknown>;
}

/** An error a client can react to, with its own problem type (RFC 9457).
 * Errors without an specific type use Nest's built-in exceptions and are
 * reported as `about:blank`.
 */
export class ProblemException extends HttpException {
  constructor(readonly problem: ProblemInit) {
    super(problem.title, problem.status);
  }
}
