/**
 * Writes each service's OpenAPI document to apps/<service>/openapi.json,
 * without starting the servers. Run with `npm run openapi:export`.
 */
import { writeFileSync } from 'fs';
import { NestFactory } from '@nestjs/core';
import { createOpenApiDocument } from '@app/common';
import { register } from '@prometheus-io/client';
import { BillingModule } from '../apps/billing/src/billing.module';
import { TicketingModule } from '../apps/ticketing/src/ticketing.module';

const services = [
  {
    name: 'ticketing',
    module: TicketingModule,
  },
  {
    name: 'billing',
    module: BillingModule,
  },
];

async function main() {
  for (const { name, module } of services) {
    const app = await NestFactory.create(module, { logger: false });
    const document = createOpenApiDocument(app);
    const file = `apps/${name}/openapi.json`;
    writeFileSync(file, JSON.stringify(document, null, 2) + '\n');
    console.log(`Wrote ${file}`);
    await app.close();
    register.clear();
  }
}
void main();
