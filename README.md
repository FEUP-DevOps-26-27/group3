# Group 3: Tickets and Billing

Group 3's part of the event management platform, built for the DevOps and
Cloud Computing course. Five groups build the platform as microservices; we
build the part that sells tickets and handles money.

| Service | What it does | Running at |
|---|---|---|
| **Ticketing** | Ticket types and availability per event, reservations that hold seats for a while, tickets, returns, and the sales of an event | https://ticketing.13-53-98-231.sslip.io |
| **Billing** | Payments for reservations, refunds for returned tickets, invoices and credit notes, and the venue charges promoters pay | https://billing.13-53-98-231.sslip.io |

Users reach both through Group 4's API Gateway, https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com (see
[Deployment](#deployment)).
Each service's routes and messages are described in
[services/README.md](services/README.md#the-two-services).

**Team:** António Fernandes, Diogo Silva, Eduardo Miranda, Eduardo Pio,
Pedro Costa.

## Architecture

```mermaid
flowchart LR
  user([Client / promoter]) -->|HTTPS + JWT| gw
  g2[Group 2<br>Events] -->|"/sales with the<br>promoter's JWT"| gw

  subgraph G4[Group 4]
    gw[API Gateway]
    mq{{RabbitMQ broker<br>Amazon MQ}}
  end

  subgraph EC2[Our EC2 instance, Docker Compose]
    caddy[Caddy<br>HTTPS]
    tk[Ticketing]
    bl[Billing]
    tkdb[(ticketing DB)]
    bldb[(billing DB)]
    prom[Prometheus]
    graf[Grafana]
  end

  gw -->|"/reservations /tickets /ticketing"| caddy
  gw -->|"/payments /invoices /venue-charges"| caddy
  caddy --> tk
  caddy --> bl
  tk --- tkdb
  bl --- bldb
  tk -->|"GET event / venue"| g2
  tk -->|"GET venue"| g5[Group 5<br>Places]
  tk <-->|messages| mq
  bl <-->|messages| mq
  g2 -->|messages| mq
  g5 -->|messages| mq
  prom -->|/metrics| tk
  prom -->|/metrics| bl
  graf --> prom
```

- Each service is a NestJS app in one monorepo, with its **own PostgreSQL
  database** (database per service) and Prisma migrations.
- The services never call each other over HTTP. They talk through
  **RabbitMQ**: Ticketing publishes on `ticketing.events`, Billing on
  `billing.events`, and both read Group 2's `events` and Group 5's `places`
  exchanges.
- Users reach us through **Group 4's API Gateway**, with a JWT signed by
  Group 4 that each service verifies again itself.
- In production both services run on one **EC2 instance** with Docker
  Compose, behind **Caddy**, which serves HTTPS.

## Quick start

You need Docker and Node.js 24 (24.15 or later, the version CI and the
Docker images use). From a clean clone, with no `npm install` first:

```bash
cd services
npm run env:init           # once: writes .env files with random local passwords
docker compose up -d --build
```

That one `docker compose` command builds both services and starts them with
their databases, a local copy of Group 4's RabbitMQ, Prometheus and Grafana.
Ticketing listens on port 8081 and Billing on 8082. Each service applies its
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

Swagger UI (`/docs`) is off under compose, which runs the services as in
production; it is on with `npm run start:ticketing` or `npm run start:billing`.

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
| [`services/docker-compose.prod.yml`](services/docker-compose.prod.yml) | Production overrides for the EC2 instance: published images, Caddy, Group 4's broker, nothing but HTTPS exposed |
| [`services/Caddyfile`](services/Caddyfile) | HTTPS for both domains; blocks `/metrics` from the internet |
| [`services/prod.env.example`](services/prod.env.example) | Every variable production needs, without values |
| [`services/observability`](services/observability) | Prometheus scrape config and the provisioned Grafana dashboard |
| [`services/rabbitmq`](services/rabbitmq) | Local copy of Group 4's broker: users, permissions and exchanges |
| [`services/postgres`](services/postgres) | Creates each database's least-privilege app user |
| [`services/scripts`](services/scripts) | `env:init` and the OpenAPI export |
| [`.github/workflows`](.github/workflows) | CI, CD and the secret scan |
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
| **Dashboard** | [`services.json`](services/observability/grafana/provisioning/dashboards/services.json): requests per second, 4xx and 5xx error ratio and p95 latency per service, plus errors per route, loaded into Grafana at startup |
| **Correlation id and structured logs** | [`libs/common/src/logging`](services/libs/common/src/logging): JSON logs (pino); the `X-Correlation-Id` header is read or created, returned, logged and carried in every message we publish |
| **Central logs** | [`log-shipping.ts`](services/libs/common/src/logging/log-shipping.ts): log lines also go to Group 4's `system.logs` exchange |
| **Authentication and roles** | [`jwks-token-verifier.ts`](services/libs/common/src/auth/jwks-token-verifier.ts) verifies the gateway's RS256 JWT against its JWKS; [`access.ts`](services/libs/common/src/auth/access.ts) checks the roles (`client`, `promoter`, `admin`) per route |
| **Service-to-service calls** | Group 2 calls through the gateway with the promoter's JWT; on a shared Docker network it may instead use the internal port with `X-Service-Name`, accepted only there ([`internal-listener.ts`](services/libs/common/src/auth/internal-listener.ts)) |
| **Least-privilege database users** | [`create-app-user.sh`](services/postgres/create-app-user.sh): the service connects as `<service>_app`, which cannot change the schema; billing's ledger tables are append-only through triggers |
| **Secrets** | No password in the repository: [`env-init.mts`](services/scripts/env-init.mts) generates them into `.env` (git-ignored) from [`.env.example`](services/.env.example); gitleaks scans the full history ([`secret-scan.yml`](.github/workflows/secret-scan.yml), [`.gitleaksignore`](.gitleaksignore)) |
| **Tests and coverage** | Unit tests next to the code (`*.spec.ts`), end-to-end tests in `apps/*/test`; the build fails below 50% coverage ([`jest.config.ts`](services/jest.config.ts)) |
| **Containers and deploy** | One [Dockerfile](services/apps/ticketing/Dockerfile) per service; ARM images published to GHCR and deployed to EC2 by [`cd.yml`](.github/workflows/cd.yml) |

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
  reads an event's sales, `GET /ticketing/events/{eventId}/sales`, while a
  promoter changes that event: through the gateway with that promoter's JWT,
  so the promoter must own the event. On a shared Docker network it can use
  the internal port 8091 with `X-Service-Name: events` instead.
- **Group 5 (places).** We read venue details directly, and Billing turns
  Group 5's `BookingConfirmed` and `BookingCancelled` messages into venue
  charges.
- **Message format.** Every message uses the envelope agreed between the
  groups: `{ messageId, type, occurredAt, schemaVersion, payload }`. The
  contracts are in [`contracts.ts`](services/libs/common/src/messaging/contracts.ts).

## Deployment

Both services run on one AWS EC2 instance with Docker Compose, using
[`docker-compose.yml`](services/docker-compose.yml) plus the overrides in
[`docker-compose.prod.yml`](services/docker-compose.prod.yml):

- **HTTPS.** [Caddy](services/Caddyfile) is the only container with open
  ports (80 and 443). It gets and renews the certificates for
  `ticketing.13-53-98-231.sslip.io` and `billing.13-53-98-231.sslip.io`
  (sslip.io turns the IP into a hostname) and forwards to the services.
- **Entry point.** Users go through Group 4's API Gateway
  (https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com), which forwards
  our paths to these URLs. Each service checks the JWT again, so calling the URLs
  directly without a valid token gets `401`.
- **Not public.** `/metrics` answers `404` from the internet; only Prometheus
  reads it inside the instance. The databases have no published ports.
  Prometheus and Grafana listen only on the instance's localhost, so they are
  reached through an SSH tunnel:

  ```bash
  ssh -L 3000:localhost:3000 -L 9090:localhost:9090 ec2-user@13.53.98.231
  ```

  then http://localhost:3000 (Grafana) and http://localhost:9090 (Prometheus).
- **Broker.** In production the services use Group 4's broker (Amazon MQ,
  `amqps`); the local RabbitMQ does not run.
- **Secrets.** They live only in `/opt/group3/services/.env` on the instance,
  filled in from [`prod.env.example`](services/prod.env.example), and the SSH
  key that CD uses is a GitHub environment secret. None is in the repository.

Quick check that it is up, directly and through the gateway (`401` there
means the gateway reached us and we asked for a token):

```bash
curl https://ticketing.13-53-98-231.sslip.io/health/ready
curl https://billing.13-53-98-231.sslip.io/health/ready
curl -i https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com/tickets/me
```

## CI and CD

[`ci.yml`](.github/workflows/ci.yml) runs on every push and pull request:

1. Lint (oxlint) and format check (Prettier).
2. Unit tests with coverage (fails below 50%) and end-to-end tests.
3. Build of both services, and a check that the OpenAPI files are up to date.
4. Migrations applied to an empty PostgreSQL, and a check that they match the
   Prisma schema.
5. Docker build of each image.
6. On `main` only: ARM images pushed to GHCR as
   `ghcr.io/feup-devops-26-27/group3-ticketing` and `group3-billing`, tagged
   `latest` and with the commit.

[`cd.yml`](.github/workflows/cd.yml) runs when CI passes on `main` (or by
hand). It copies the compose files to the instance over SSH, pulls the images
of that commit, restarts the stack and waits until every service is healthy,
then removes the images no container uses. Deploys run one at a time.

[`secret-scan.yml`](.github/workflows/secret-scan.yml) runs gitleaks over the
whole git history on every push and pull request.
