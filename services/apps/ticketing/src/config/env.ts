import { baseEnvSchema } from '@app/common';
import { z } from 'zod';

const optionalUrl = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().url().optional(),
);

/** Environment of the ticketing service. */
export const envSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().min(1).default('ticketing'),
  PORT: z.coerce.number().int().positive().default(8081),
  EVENTS_URL: optionalUrl,
  PLACES_URL: optionalUrl,
  RESERVATION_HOLD_SECONDS: z.coerce.number().int().positive().default(600),
  RESERVATION_SWEEP_SECONDS: z.coerce.number().int().positive().default(15),
});

export type Env = z.infer<typeof envSchema>;
