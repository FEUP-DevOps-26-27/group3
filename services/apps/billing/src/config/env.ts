import { baseEnvSchema } from '@app/common';
import { z } from 'zod';

/** Environment of the billing service. */
export const envSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().min(1).default('billing'),
  PORT: z.coerce.number().int().positive().default(8082),
  VENUE_CHARGE_SWEEP_SECONDS: z.coerce.number().int().positive().default(3600),
});

export type Env = z.infer<typeof envSchema>;
