import { baseEnvSchema } from '@app/common';
import { z } from 'zod';

/** Environment of the ticketing service. */
export const envSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().min(1).default('ticketing'),
  PORT: z.coerce.number().int().positive().default(8081),
});

export type Env = z.infer<typeof envSchema>;
