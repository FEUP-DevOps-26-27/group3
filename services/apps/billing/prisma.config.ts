import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

// Locally, read DATABASE_URL from the service's .env, as the service does.
const envFile = path.join(__dirname, '.env');
if (!process.env.DATABASE_URL && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  schema: path.join(__dirname, 'prisma/schema.prisma'),
  migrations: { path: path.join(__dirname, 'prisma/migrations') },
  // Not needed by `prisma generate`, so it may be unset in a build.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
