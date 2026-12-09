# Group 3 services: Ticketing and Billing

NestJS monorepo with the two services of the Tickets and Billing subsystem.

| Path | What it is | Port |
|---|---|---|
| `apps/ticketing` | Ticket types, availability, reservations and tickets | 8081 |
| `apps/billing` | Payments, refunds, invoices and venue charges | 8082 |
| `libs/common` | Shared infrastructure (imported as `@app/common`) | - |

The API contracts are in `../Delivery 2/openapi/`.

## Requirements

Node.js 20 or later.

## Commands

```bash
npm install

npm run start:ticketing      # ticketing in watch mode
npm run start:billing        # billing in watch mode

npx nest build ticketing     # build to dist/apps/ticketing
npx nest build billing       # build to dist/apps/billing

npm test                     # unit tests
npm run test:e2e             # end-to-end tests
npm run lint                 # oxlint
```

Each service reads its port from `PORT`.
