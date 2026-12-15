# Group 3 services: Ticketing and Billing

NestJS monorepo with the two services of the Tickets and Billing subsystem.
This is the developer guide; for what the services do, the one-command
startup and where each practice lives, see the [root README](../README.md).

| Path | What it is | Port |
|---|---|---|
| `apps/ticketing` | Ticket types, availability, reservations and tickets | 8081 |
| `apps/billing` | Payments, refunds, invoices and venue charges | 8082 |
| `libs/common` | Shared infrastructure (imported as `@app/common`) | - |

The API contracts are in `apps/<service>/openapi.json` (OpenAPI 3), written
from the code by `npm run openapi:export`. Outside production (e.g. with
`npm run start:*`) each service also serves Swagger UI at `/docs`.

## The two services

Paths are as seen through Group 4's Gateway. Every route needs a valid JWT;
"holder", "payer" and "owner" are checked in the service and answer `403`
otherwise. Both services also serve `/health/live`, `/health/ready` and
`/metrics`.

### Ticketing

Full contract: [`apps/ticketing/openapi.json`](apps/ticketing/openapi.json).

| Route | What it does | Who may call |
|---|---|---|
| `GET /ticketing/events/{eventId}/availability` | Tickets left of each ticket type | Any signed-in user |
| `GET /ticketing/events/{eventId}/sales` | Sales of an event | `promoter` who owns the event |
| `PUT /ticketing/events/{eventId}/ticket-types` | Set the ticket types and prices | `promoter` who owns the event |
| `POST /reservations` | Reserve tickets (held for 10 minutes) | Any signed-in user |
| `GET /reservations/{reservationId}` | A reservation (poll until `CONFIRMED`) | Its holder |
| `DELETE /reservations/{reservationId}` | Cancel a held reservation | Its holder |
| `GET /tickets/me` | My tickets | Any signed-in user |
| `GET /tickets/{ticketId}` | A ticket, with its event and venue | Its holder |
| `POST /tickets/{ticketId}/return` | Return a ticket (a refund follows) | Its holder |

| Messages | Exchange |
|---|---|
| Publishes `ReservationCreated`, `ReservationExpired`, `ReservationCancelled`, `TicketsIssued`, `IssueRefused`, `TicketsCancelled` | `ticketing.events` |
| Consumes `PaymentAuthorised` (then issues the tickets) | `billing.events` |
| Consumes `EventPublished`, `EventPostponed`, `EventPlaceChanged`, `EventUpdated`, `EventCancelled`, `EventCompleted` (its copy of each event) | `events` (Group 2) |

Variables that matter for Ticketing, besides the database, broker and gateway
ones common to both ([`env.schema.ts`](libs/common/src/config/env.schema.ts)):

| Variable | Default | What it is |
|---|---|---|
| `INTERNAL_PORT` | unset | Second port for `X-Service-Name` calls on a private network (see below) |
| `EVENTS_URL`, `PLACES_URL` | unset | Group 2's Events and Group 5's Places, read when an event or venue is not in the local copy |
| `RESERVATION_HOLD_SECONDS` | `600` | How long a reservation holds its tickets |
| `RESERVATION_SWEEP_SECONDS` | `15` | How often expired reservations are released |

### Billing

Full contract: [`apps/billing/openapi.json`](apps/billing/openapi.json).

| Route | What it does | Who may call |
|---|---|---|
| `POST /payments` | Pay for a reservation (authorise); needs an `Idempotency-Key` header | The reservation's holder |
| `GET /payments/{paymentId}` | A payment, with its refunds and invoice | Its payer |
| `GET /invoices/me` | My invoices and credit notes | Any signed-in user |
| `GET /invoices/{invoiceId}` | An invoice, as JSON or as PDF (`Accept: application/pdf`) | Its owner |
| `GET /venue-charges` | Venue charges | `promoter` (own), `admin` (all) |
| `POST /venue-charges/{chargeId}/payments` | Pay a venue charge | `promoter` who owns it |

Payments go to a fake provider: a card token starting with `tok_decline` is
declined.

| Messages | Exchange |
|---|---|
| Publishes `PaymentAuthorised`, `PaymentCaptured`, `AuthorisationReleased`, `RefundCompleted`, `VenueChargeCreated`, `VenueChargePaid` | `billing.events` |
| Consumes `ReservationCreated`, `ReservationExpired`, `ReservationCancelled` (its copy of each reservation), `TicketsIssued` (capture and invoice), `IssueRefused` (release the authorisation), `TicketsCancelled` (refund and credit note) | `ticketing.events` |
| Consumes `BookingConfirmed`, `BookingCancelled` (venue charges) | `places` (Group 5) |

Its own variable:

| Variable | Default | What it is |
|---|---|---|
| `VENUE_CHARGE_SWEEP_SECONDS` | `3600` | How often unpaid venue charges past their booking's last day expire |

Every message uses the envelope agreed between the groups,
`{ messageId, type, occurredAt, schemaVersion, payload }`
([`contracts.ts`](libs/common/src/messaging/contracts.ts)). Each consumer
queue is named `g3.<service>.<type>` and dead-letters to `<queue>.dlq`.

## Requirements

Node.js 24 (24.15 or later), as in CI and the Docker images. `package.json`
declares it under `engines`.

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
load `apps/<service>/.env`, which `npm run env:init` creates (see below).
Without it a service refuses to start and names the missing variables.

## Local passwords

No password is committed. Before the first `docker compose up` or
`npm run start:*`, run once:

```bash
npm run env:init
```

It writes `.env` from `.env.example` with a random value for every
`change-me` (databases, local broker users, Grafana admin), and
`apps/<service>/.env` from `apps/<service>/.env.example` with those values.
Existing files are kept; `npm run env:init -- --force` writes them again.
A database volume keeps the passwords it was created with, so after new
passwords run `docker compose down -v` once.

`docker compose` reads `.env` and stops with a clear message if a password is
missing. The local broker's users get their passwords from the same file
(`rabbitmq/render-definitions.sh` fills `rabbitmq/definitions.template.json`
when the container starts). Production passwords, Group 4's broker included,
go only in the `.env` on the EC2 instance (see `prod.env.example` and the
root README's Deployment section).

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
route verifies.

**In production**, Group 2 reads an event's sales through the Gateway too,
forwarding the token of the promoter who is changing the event, so the usual
rule applies: the promoter must own the event.

**On a shared Docker network** (local or a combined compose), another group's
service may instead call with only an `X-Service-Name` header, as Groups 2
and 5 also accept. Anyone could send that header, so ticketing accepts it
only on a second port, `INTERNAL_PORT` (8091 in compose), which is never
published. The public port ignores the header.

| Route | Service | Header |
|---|---|---|
| `GET /ticketing/events/{eventId}/sales` | Events (Group 2) | `X-Service-Name: events` |

There Group 2 points its `TICKETS_API_URL` at `http://<ticketing host>:8091`.
