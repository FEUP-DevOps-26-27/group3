# Group 3: Tickets and Billing

Group 3's part of the event management platform, built for the DevOps and
Cloud Computing course. Five groups build the platform as microservices; we
build the part that sells tickets and handles money.

Deploy URL: https://billing.13-53-98-231.sslip.io

| Service | What it does | Port |
|---|---|---|
| **Ticketing** | Ticket types and availability per event, reservations that hold seats for a while, tickets, returns, and the sales of an event | 8081 |
| **Billing** | Payments for reservations, refunds for returned tickets, invoices and credit notes, and the venue charges promoters pay | 8082 |

**Team:** António Fernandes, Diogo Silva, Eduardo Miranda, Eduardo Pio,
Pedro Costa.

## Architecture

```mermaid
flowchart LR
  user([Client / promoter]) -->|HTTPS + JWT| gw[Group 4<br>API Gateway]
  gw -->|/reservations /tickets /ticketing| tk[Ticketing<br>:8081]
  gw -->|/payments /invoices /venue-charges| bl[Billing<br>:8082]
  g2[Group 2<br>Events] -->|X-Service-Name<br>internal port 8091| tk
  tk -->|X-Service-Name| g2
  tk -->|X-Service-Name| g5[Group 5<br>Places]
  tk --- tkdb[(ticketing DB)]
  bl --- bldb[(billing DB)]
  tk <-->|events| mq{{RabbitMQ<br>Group 4 broker}}
  bl <-->|events| mq
  g2 -->|events| mq
  g5 -->|events| mq
  prom[Prometheus] -->|/metrics| tk
  prom -->|/metrics| bl
  graf[Grafana] --> prom
```

- Each service is a NestJS app in one monorepo, with its **own PostgreSQL
  database** (database per service) and Prisma migrations.
- The services never call each other over HTTP. They talk through
  **RabbitMQ**: Ticketing publishes on `ticketing.events`, Billing on
  `billing.events`, and both read Group 2's `events` and Group 5's `places`
  exchanges.
- Users reach us only through **Group 4's API Gateway**, which signs a JWT
  that we verify ourselves.

## Quick start

You need Docker and Node.js 24 (24.15 or later, the version CI and the
Docker images use). From a clean clone, with no `npm install` first:

```bash
cd services
npm run env:init           # once: writes .env files with random local passwords
docker compose up -d --build
```

That one `docker compose` command builds both services and starts them with
their databases, RabbitMQ, Prometheus and Grafana. Each service applies its
database migrations when it starts. Data is kept in named volumes, so
`docker compose down` followed by `up` keeps it.

| What | URL |
|---|---|
| Is it up? | http://localhost:8081/health/ready, http://localhost:8082/health/ready |
| Metrics | http://localhost:8081/metrics, http://localhost:8082/metrics |
| Grafana (user `admin`, password `GRAFANA_ADMIN_PASSWORD` in `services/.env`) | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| RabbitMQ management (user `dcn_admin`, password `RABBITMQ_ADMIN_PASSWORD`) | http://localhost:15672 |

The services have no page at `/`, so http://localhost:8081 on its own answers
`404 Not Found`. That 404 means the service is running.

Swagger UI is off in production, and compose runs the services with
`NODE_ENV=production`. To browse the routes, read the OpenAPI files (see
below) or start a service with `npm run start:ticketing` or
`npm run start:billing`, which serve Swagger UI at
http://localhost:8081/docs and http://localhost:8082/docs (stop the
container first with `docker compose stop ticketing billing`, since it uses
the same port).

Protected routes need a JWT from Group 4's gateway. To get one locally, run
Group 4's stack from their repository (gateway on port 8080); our compose
file already points `GATEWAY_URL` at it.

To run the services outside Docker, run tests or change the database, see
[services/README.md](services/README.md).

## Repository map

| Path | What it holds |
|---|---|
| [`services/apps/ticketing`](services/apps/ticketing) | Ticketing service: code, Prisma schema and migrations, Dockerfile, OpenAPI |
| [`services/apps/billing`](services/apps/billing) | Billing service: same layout |
| [`services/libs/common`](services/libs/common/src) | Code both services share (auth, logging, metrics, messaging, outbox, resilience, health, errors) |
| [`services/docker-compose.yml`](services/docker-compose.yml) | The whole local stack |
| [`services/observability`](services/observability) | Prometheus scrape config and the provisioned Grafana dashboard |
| [`services/rabbitmq`](services/rabbitmq) | Local copy of Group 4's broker: users, permissions and exchanges |
| [`services/postgres`](services/postgres) | Creates each database's least-privilege app user |
| [`services/scripts`](services/scripts) | `env:init` and the OpenAPI export |
| [`.github/workflows`](.github/workflows) | CI and the secret scan |
| [`Delivery 1`](Delivery%201) | Delivery 1 design report |

## Where to find each practice

| Topic | Where |
|---|---|
| **API contracts (OpenAPI 3)** | [`ticketing/openapi.json`](services/apps/ticketing/openapi.json), [`billing/openapi.json`](services/apps/billing/openapi.json), generated from the code by `npm run openapi:export`; CI fails if they are out of date. Swagger UI at `/docs` outside production. |
| **Errors** | Every error is an RFC 9457 problem details body: [`libs/common/src/errors`](services/libs/common/src/errors) |
| **Retry with backoff** | [`resilience/retry.ts`](services/libs/common/src/resilience/retry.ts): 3 attempts, exponential backoff with jitter, only on timeouts, 5xx and 429 |
| **Circuit breaker** | [`resilience/circuit-breaker.ts`](services/libs/common/src/resilience/circuit-breaker.ts): opens after 5 failures in a row, tries again after 30 s; one breaker per upstream in [`upstream.client.ts`](services/apps/ticketing/src/events/upstream.client.ts) (Group 2 Events, Group 5 Places), with a 2 s timeout per call |
| **Transactional outbox** | [`libs/common/src/outbox`](services/libs/common/src/outbox): messages are saved in the same transaction as the change and published afterwards, so a broker outage loses nothing |
| **Dead-letter queues** | [`messaging.module.ts`](services/libs/common/src/messaging/messaging.module.ts): each queue gets a `<queue>.dlq` through the service's `<prefix>.dlx` |
| **Health checks** | [`libs/common/src/health`](services/libs/common/src/health): `/health/live` and `/health/ready` (database and broker), used by the compose healthchecks |
| **Metrics** | [`libs/common/src/metrics`](services/libs/common/src/metrics): `http_requests_total`, `http_request_errors_total` and the `http_request_duration_seconds` histogram, per service and route |
| **Dashboard** | [`services.json`](services/observability/grafana/provisioning/dashboards/services.json): requests per second, 5xx ratio and p95 latency per service, loaded into Grafana at startup |
| **Correlation id and structured logs** | [`libs/common/src/logging`](services/libs/common/src/logging): JSON logs (pino); the `X-Correlation-Id` header is read or created, returned, logged and carried in every message we publish |
| **Central logs** | [`log-shipping.ts`](services/libs/common/src/logging/log-shipping.ts): log lines also go to Group 4's `system.logs` exchange |
| **Authentication and roles** | [`jwks-token-verifier.ts`](services/libs/common/src/auth/jwks-token-verifier.ts) verifies the gateway's RS256 JWT against its JWKS; [`access.ts`](services/libs/common/src/auth/access.ts) checks the roles (`client`, `promoter`, `admin`) per route |
| **Service-to-service calls** | [`internal-listener.ts`](services/libs/common/src/auth/internal-listener.ts): `X-Service-Name` is accepted only on the internal port, which is never published |
| **Least-privilege database users** | [`create-app-user.sh`](services/postgres/create-app-user.sh): the service connects as `<service>_app`, which cannot change the schema; billing's ledger tables are append-only through triggers |
| **Secrets** | No password in the repository: [`env-init.mts`](services/scripts/env-init.mts) generates them into `.env` (git-ignored) from [`.env.example`](services/.env.example); gitleaks scans the full history ([`secret-scan.yml`](.github/workflows/secret-scan.yml), [`.gitleaksignore`](.gitleaksignore)) |
| **Tests and coverage** | Unit tests next to the code (`*.spec.ts`), end-to-end tests in `apps/*/test`; the build fails below 50% coverage ([`jest.config.ts`](services/jest.config.ts)) |
| **Containers** | One [Dockerfile](services/apps/ticketing/Dockerfile) per service; images published to GHCR |

## Working with the other groups

- **Group 4 (gateway, users, broker).** The gateway forwards
  `/reservations/*`, `/tickets/*` and `/ticketing/*` to Ticketing and
  `/payments/*`, `/invoices/*` and `/venue-charges/*` to Billing, with the
  same path. Every request carries the gateway's JWT (`iss` is the gateway,
  `aud` is `dcn-event-platform`, `sub` is the user id). On the broker we use
  our own users `g3-ticketing` and `g3-billing`, publish only to our own
  exchange and `system.logs`, and prefix our queues with `g3.ticketing.` and
  `g3.billing.`.
- **Group 2 (events).** We keep a local copy of each event from Group 2's
  messages (published, postponed, place changed, updated, cancelled,
  completed), and read an event directly when we do not have it yet. Group 2
  reads an event's sales from `GET /ticketing/events/{eventId}/sales` on the
  internal port 8091 with `X-Service-Name: events`.
- **Group 5 (places).** We read venue details directly, and Billing turns
  Group 5's `BookingConfirmed` and `BookingCancelled` messages into venue
  charges.
- **Message format.** Every message uses the envelope agreed between the
  groups: `{ messageId, type, occurredAt, schemaVersion, payload }`. The
  contracts are in [`contracts.ts`](services/libs/common/src/messaging/contracts.ts).

## Continuous integration

[`ci.yml`](.github/workflows/ci.yml) runs on every push and pull request:

1. Lint (oxlint) and format check (Prettier).
2. Unit tests with coverage (fails below 50%) and end-to-end tests.
3. Build of both services, and a check that the OpenAPI files are up to date.
4. Migrations applied to an empty PostgreSQL, and a check that they match the
   Prisma schema.
5. Docker build of each image.
6. On `main` only: images pushed to GHCR as
   `ghcr.io/feup-devops-26-27/group3-ticketing` and `group3-billing`.

[`secret-scan.yml`](.github/workflows/secret-scan.yml) runs gitleaks over the
whole git history on every push and pull request.
