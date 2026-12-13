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
npm run prisma:generate      # Prisma Client of both services

npm run start:ticketing      # ticketing in watch mode
npm run start:billing        # billing in watch mode

npx nest build ticketing     # build to dist/apps/ticketing
npx nest build billing       # build to dist/apps/billing

npm test                     # unit tests
npm run test:e2e             # end-to-end tests
npm run lint                 # oxlint
```

Each service reads its port from `PORT`.
For local development, `npm run start:ticketing` and `npm run start:billing`
load `apps/<service>/.env` when present, otherwise they fall back to
`apps/<service>/.env.example`.

## Database

Each service has its own PostgreSQL database and Prisma schema, in `apps/<service>/prisma/`. The Prisma CLI reads `DATABASE_URL` from the environment or from the service's `.env`.

```bash
docker compose up -d ticketing-db billing-db

npm run prisma:deploy                      # apply pending migrations to both databases
npm run prisma:migrate:ticketing -- --name <change>   # after editing the ticketing schema
npm run prisma:migrate:billing -- --name <change>     # after editing the billing schema
```

In Docker, each service applies its pending migrations when it starts.

**Least privilege.** Each database has two users. The schema owner (e.g. `billing`) runs the migrations, through `MIGRATION_DATABASE_URL`. The service itself connects as `<service>_app` (`DATABASE_URL`), which can read and write rows but cannot create, alter or drop anything. The app user is created by `postgres/create-app-user.sh` when the database volume is first created, so an older volume needs `docker compose down -v` once. In billing, invoices, credit notes and refunds are also append-only: database triggers refuse any update or delete, whoever connects.

## Calls from other groups' services

Users reach us through Group 4's Gateway with a JWT, which every protected
route verifies. Other groups' services call some routes directly, with only an
`X-Service-Name` header, as Groups 2 and 5 also do. Anyone could send that
header, so ticketing accepts it only on a second port, `INTERNAL_PORT` (8091
in compose), which is never published: only services on the same Docker
network reach it. The public port ignores the header.

| Route | Service | Header |
|---|---|---|
| `GET /ticketing/events/{eventId}/sales` | Events (Group 2) | `X-Service-Name: events` |

Group 2 points its `TICKETS_API_URL` at `http://<ticketing host>:8091`.
