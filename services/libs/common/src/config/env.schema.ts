import { z } from 'zod';

/**
 * Variables every service needs. Each service extends this schema
 * with its own defaults and passes it to the `validateEnv`
 */
export const baseEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  SERVICE_NAME: z.string().min(1),
  PORT: z.coerce.number().int().positive(),
  /**
   * Second listener for other groups' services, on the private network
   * only: never publish it. Unset: no internal listener.
   */
  INTERNAL_PORT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  /** Lowest level also sent to the shared `system.logs` exchange; `silent` sends none */
  LOG_SHIP_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z
    .string()
    .url()
    .refine(
      (url) => url.startsWith('postgresql://') || url.startsWith('postgres://'),
      { message: 'must be a PostgreSQL connection string' },
    ),
  RABBITMQ_URL: z
    .string()
    .url()
    .refine((url) => url.startsWith('amqp://') || url.startsWith('amqps://'), {
      message: 'must be an AMQP connection',
    }),
  /** Group 4's API Gateway; its keys are at `/.well-known/jwks.json` */
  GATEWAY_URL: z.string().url(),
  /** Expected `iss` of the tokens. Default: GATEWAY_URL */
  JWT_ISSUER: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional(),
  ),
  JWT_AUDIENCE: z.string().min(1).default('dcn-event-platform'),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;

/**
 * Builds the `validate` function for `ConfigModule.forRoot`. The service refuses to start,
 * listing evert invalid variable, instead of failing later on first use.
 */
export function validateEnv<T extends z.ZodType>(schema: T) {
  return (config: Record<string, unknown>): z.infer<T> => {
    const result = schema.safeParse(config);
    if (!result.success) {
      const problems = result.error.issues
        .map((issue) => ` -${issue.path.join('.')}:${issue.message}`)
        .join(`\n`);
      throw new Error(`Invalid environment variables:\n${problems}`);
    }
    return result.data;
  };
}
