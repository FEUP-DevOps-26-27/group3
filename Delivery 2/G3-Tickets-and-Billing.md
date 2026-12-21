# Tickets and Billing

**Group 3 - the Tickets and Billing subsystem of the Event Management system**

Devops and Cloud Computing - COSN Delivery 2 - December 2026

**Members**

- António Fernandes - up202510620
- Diogo Silva - up202500542
- Eduardo Miranda - up202210537
- Eduardo Pio - up202510622
- Pedro Costa - up202206180

**Problem:** The Event Management system lets promoters organize events at venues and lets users buy tickets for them. It is built as microservices by five groups. Group 3 builds the part that sells tickets and handles money: attendees reserve and pay for tickets, return them and get refunds; promoters set ticket types and prices, see their sales and pay for the venues they book. Sales must never exceed an event's capacity, nobody may be charged twice or charged without receiving tickets, and every payment, invoice and refund must be recorded.

**Repository:** https://github.com/FEUP-DevOps-26-27/group3

**Running system:** through Group 4's API Gateway, https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com. Our services run at https://ticketing.13-53-98-231.sslip.io and https://billing.13-53-98-231.sslip.io.

---

## Contents

0. How to read this report
1. Architecture
   1.1 Architecture diagram
   1.2 Services and their operations
   1.3 Data management
   1.4 Communication
   1.5 Security design
2. Implementation
   2.1 Operations
   2.2 OpenAPI specification
   2.3 Security implementation
   2.4 Secrets management
   2.5 Containers and deployment
   2.6 Asynchronous messaging
   2.7 Continuous integration and delivery
   2.8 Project management on GitHub
3. Resilience patterns
4. Observability patterns
5. Integration
6. Known limitations

References

---

# 0. How to read this report

Delivery 1 (`Delivery 1/G3-Tickets-and-Billing.md`) designed the subsystem: requirements, domain model, operations, the two services and the purchase saga. This report describes what we built from that design, why, and where to find it. Where the implementation differs from Delivery 1, the difference is stated and justified.

Each section matches one item of the grading rubric and has the same three parts: **what we did and why**, **where it is** (a link to the repository) and **how we show it** in the demo. Table 0 maps the items to the sections.

*Table 0: Rubric items, sections and demo steps.*

| Rubric item | Section | Demo step |
|---|---|---|
| Architecture diagram | 1.1 | Walk-through |
| Services and their operations | 1.2 | Walk-through |
| Data management | 1.3 | Walk-through |
| Communication | 1.4 | Walk-through |
| Security design | 1.5 | Walk-through |
| Operations work | 2.1 | a |
| OpenAPI specification | 2.2 | b |
| Security implementation | 2.3 | c |
| Secrets management | 2.4 | g |
| Containers and deployment | 2.5 | Before the checks |
| Asynchronous messaging | 2.6 | d |
| Continuous integration | 2.7 | g |
| Project management on GitHub | 2.8 | g |
| First resilience pattern | 3.1 | e |
| Second resilience pattern | 3.2 | e |
| Application metrics and dashboards | 4.1 | f |
| Second observability pattern | 4.2 | f |
| End-to-end scenario | 5.1 | Scenario |
| Shared infrastructure | 5.2 | Scenario |
| Integrated deployment | 5.3 | Before the scenario |

Links point to the `main` branch of the repository. Class material is cited by deck and topic, for example *DCN_lect5, Resiliency*.

---

# 1. Architecture

## 1.1 Architecture diagram

Figure 1 shows our two services, their databases, Group 4's Gateway, Users service and message broker, and the services of Groups 1, 2 and 5 we interact with. Every arrow is labelled:

- **sync**: a synchronous HTTP call, labelled with its REST endpoint;
- **async**: a message, labelled with the RabbitMQ exchange (section 1.4) and the routing keys (message types) that travel on it.

![Group 3 architecture and its integrations](architecture.png)

*Figure 1: Group 3's subsystem and the services it interacts with.*

The same arrows, as tables, so that every label can be checked against the code:

*Table 1: Synchronous calls.*

| From | To | Endpoint | Where |
|---|---|---|---|
| Client | Gateway (G4) → Ticketing | `/reservations/*`, `/tickets/*`, `/ticketing/*` | [`apps/ticketing/src`](https://github.com/FEUP-DevOps-26-27/group3/tree/main/services/apps/ticketing/src) controllers |
| Client | Gateway (G4) → Billing | `/payments/*`, `/invoices/*`, `/venue-charges/*` | [`apps/billing/src`](https://github.com/FEUP-DevOps-26-27/group3/tree/main/services/apps/billing/src) controllers |
| Ticketing, Billing | Gateway (G4) | `GET /.well-known/jwks.json` (signing keys) | [`jwks-token-verifier.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/jwks-token-verifier.ts) |
| Ticketing | Events (G2) | `GET /events/{eventId}` | [`upstream.client.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/upstream.client.ts) |
| Ticketing | Places (G5) | `GET /venues/{placeId}` | [`upstream.client.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/upstream.client.ts) |
| Events (G2) | Gateway (G4) → Ticketing | `GET /ticketing/events/{eventId}/sales`, with the promoter's JWT | [`events.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/events.controller.ts), [`internal-listener.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/internal-listener.ts) |
| Reviews (G1) | Gateway (G4) → Ticketing | `GET /tickets/me?eventId={eventId}`, with the reviewer’s JWT, to check attendance | [`clients/tickets.py`](https://github.com/FEUP-DevOps-26-27/Group-1/blob/main/src/review_service/clients/tickets.py) |
| Prometheus | Ticketing, Billing | `GET /metrics` | [`prometheus.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/observability/prometheus.yml) |

The asynchronous arrows are listed with their queues in Table 6 (section 1.4).

**Demo.** Open this diagram, then show that every service on it is running: `demo-health` (liveness and readiness of both services, Prometheus targets) on the deployed system, which the teachers accepted as the shared environment, and `docker compose ps` on Group 4's integrated compose (section 5.3).

## 1.2 Services and their operations

*Slides: DCN_lect3 (system operations, commands and queries; decompose by business capability and by subdomain).*

### Decomposition

We kept the decomposition of Delivery 1 (section 3.1): **decompose by business capability**. Group 3 does two things for the business: it **sells tickets** and it **collects and returns money**. Each became a service:

- **Ticketing** owns availability, ticket types and prices, reservations (holds) and tickets.
- **Billing** owns payments, refunds, invoices and credit notes, and the venue charges promoters pay.

The boundaries were also checked as subdomains: Ticketing is the core subdomain (selling without overselling), Billing is a supporting subdomain with its own rules (append-only financial records, a payment provider, legal documents). They change for different reasons (a new payment provider concerns only Billing; a new hold or return rule only Ticketing) and keep different data with different access rules. We rejected one service (payment rules and financial data mixed with ticket logic) and three services (ticket billing and venue billing would duplicate the same provider, invoices and ledger). The cost of two services is that a purchase spans two databases, so it is a saga (section 1.3).

### Operations

A **command** changes data; a **query** only reads it (DCN_lect3). Table 2 lists every operation we implemented. Section 2.1 relies on this list: everything here works through the API, and nothing that is not implemented is listed.

*Table 2: Operations by service. Paths are as seen through the Gateway.*

| Service | Type | Operation | Endpoint | Who may call |
|---|---|---|---|---|
| Ticketing | Query | Availability of each ticket type of an event | `GET /ticketing/events/{eventId}/availability` | Any signed-in user |
| Ticketing | Query | Sales of an event | `GET /ticketing/events/{eventId}/sales` | `promoter` who owns the event (also when Group 2 calls it on the promoter's behalf) |
| Ticketing | Command | Set an event's ticket types and prices | `PUT /ticketing/events/{eventId}/ticket-types` | `promoter` who owns the event |
| Ticketing | Command | Reserve tickets (10-minute hold) | `POST /reservations` | Any signed-in user |
| Ticketing | Query | A reservation (poll until `CONFIRMED`) | `GET /reservations/{reservationId}` | Its holder |
| Ticketing | Command | Cancel a held reservation | `DELETE /reservations/{reservationId}` | Its holder |
| Ticketing | Query | My tickets | `GET /tickets/me` | Any signed-in user |
| Ticketing | Query | A ticket, with its event and venue | `GET /tickets/{ticketId}` | Its holder |
| Ticketing | Command | Return a ticket (refund follows) | `POST /tickets/{ticketId}/return` | Its holder |
| Billing | Command | Pay for a reservation (authorise) | `POST /payments` (`Idempotency-Key` header) | The reservation's holder |
| Billing | Query | A payment, with refunds and invoice | `GET /payments/{paymentId}` | Its payer |
| Billing | Query | My invoices and credit notes | `GET /invoices/me` | Any signed-in user |
| Billing | Query | An invoice (JSON, or PDF with `Accept: application/pdf`) | `GET /invoices/{invoiceId}` | Its owner |
| Billing | Query | Venue charges | `GET /venue-charges` | `promoter` (own), `admin` (all) |
| Billing | Command | Pay a venue charge | `POST /venue-charges/{chargeId}/payments` | `promoter` who owns it |

Each service also reacts to messages (Table 6). Those handlers are commands too, triggered by an event instead of a request: for example Billing turns `TicketsIssued` into a capture and an invoice, and Ticketing turns `PaymentAuthorised` into tickets.

**Changes since Delivery 1.** Paths lost their `/ticketing` and `/billing` prefixes where Group 4's Gateway routes by the first path segment (Group 4's integration guide). The identity headers (`X-User-Id`, `X-User-Roles`) were replaced by a JWT the service verifies (section 1.5).

**Demo.** Run one command (`POST /reservations`, handled by Ticketing) and one query (`GET /invoices/me`, handled by Billing): the `demo-purchase` script shows both, and each log line carries its `service` field.

## 1.3 Data management

*Slides: DCN_lect6 (database per service, data composition, materialised view by asynchronous events, saga).*

### A database per service

Ticketing and Billing each own a PostgreSQL database ([`ticketing/prisma/schema.prisma`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/prisma/schema.prisma), [`billing/prisma/schema.prisma`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/prisma/schema.prisma)). Neither service reads the other's tables: they exchange messages. Each service connects as a least-privilege user (`<service>_app`) that can read and write rows but not change the schema; only the migrations run as the owner ([`create-app-user.sh`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/postgres/create-app-user.sh)).

### Data owned by others

*Table 3: How we obtain each piece of data we do not own, and why.*

| Data | Owner | How we obtain it | Why |
|---|---|---|---|
| Event: dates, promoter, place, `maxTickets` | Events (G2) | **Local copy kept up to date by events** (`EventCopy` in Ticketing), from `EventPublished`, `EventPostponed`, `EventPlaceChanged`, `EventUpdated`, `EventCancelled`, `EventCompleted` ([`event-copy.service.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/event-copy.service.ts)) | Selling must work while G2 is down, and a reservation must not wait for a remote call. Being a few seconds behind is harmless: a late cancellation cancels and refunds every ticket sold (Delivery 1, section 3.3). |
| Event we have not received yet | Events (G2) | **API composition** fallback: `GET /events/{eventId}`, once, stored in the copy | Covers a reservation that arrives before `EventPublished` is processed. |
| Venue name and address | Places (G5) | **API composition, cached in the copy**: `GET /venues/{placeId}` when the event is published or moves | Places publishes no venue messages, so a call is the only way; it happens once per event, never during a sale. |
| Booking amount | Places (G5) | **Local copy by events**: `BookingConfirmed` creates a venue charge, `BookingCancelled` cancels it ([`venue-charges.service.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/venue-charges/venue-charges.service.ts)) | Only Places knows the daily rate; the amount comes from its owner. |
| Reservation (holder, total, expiry) | Ticketing | **Local copy by events** in Billing (`ReservationCopy`), from `ReservationCreated`, `ReservationExpired`, `ReservationCancelled` ([`reservation-copy.service.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/reservations/reservation-copy.service.ts)) | Billing checks the amount and the payer of `POST /payments` without calling Ticketing. |
| User identity and roles | Users (G4) | Read from the verified JWT (`sub`, `roles`) on each request | Nothing to store: the token carries it. |

### Operations that change data in more than one service

*Table 4: Multi-service operations and how they stay consistent.*

| Operation | Services | How |
|---|---|---|
| Buy tickets | Ticketing, Billing | **Choreographed saga** (Delivery 1, section 4.4): Ticketing holds the tickets → `ReservationCreated`; Billing authorises the amount → `PaymentAuthorised`; Ticketing issues the tickets if the hold is still valid → `TicketsIssued`, and Billing captures and issues the invoice; otherwise Ticketing sends `IssueRefused` and Billing releases the authorisation (compensation). |
| Return a ticket | Ticketing, Billing | Ticketing marks the ticket returned → `TicketsCancelled` (reason `RETURNED`); Billing refunds the price and issues a credit note → `RefundCompleted`. |
| Event cancelled by the promoter | Events (G2), Ticketing, Billing | `EventCancelled` → Ticketing cancels held reservations and valid tickets → `TicketsCancelled` (reason `EVENT_CANCELLED`) → Billing refunds. |
| Venue booking | Places (G5), Billing, Events (G2) | `BookingConfirmed` → charge created; the promoter pays → `VenueChargePaid`, published for G2 (G2 does not wait for it yet, section 6). |

Two mechanisms make these steps safe:

- **Transactional outbox.** Every message is written to `outbox_message` in the same database transaction as the change, and a relay publishes it afterwards ([`outbox.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/outbox/outbox.module.ts)). A change is never saved without its message, nor a message sent for a change that was rolled back.
- **Idempotent handlers.** The outbox row id is the message id, and each handler checks state before acting, so a message delivered twice has no second effect. Handlers also accept messages out of order: if `ReservationExpired` reaches Billing before `ReservationCreated`, the copy stays ended.

**Eventual consistency, visible to the client.** Billing learns about a reservation from `ReservationCreated`, usually within a second. A payment sent before that answers `422 unknown-reservation`, and the client retries; the demo scripts do so.

**Demo.** In the end-to-end scenario (section 5.1, step 8), `GET /tickets/{ticketId}` shows the event's title and dates, copied from Group 2's `EventPublished`, and the venue's name and address, read from Group 5 by `GET /venues/{placeId}`; the Ticketing log shows the `EventPublished` delivery and the call to Places.

## 1.4 Communication

*Slides: DCN_lect4 (synchronous and asynchronous communication, message brokers); Aula 8 (topics, keys, consumer groups).*

### Synchronous or asynchronous

The rule we followed: **a user waiting for an answer gets a synchronous call; anything that changes another service's data is an asynchronous event.** Table 5 applies it to every interaction.

*Table 5: Why each interaction is synchronous or asynchronous.*

| Interaction | Style | Why |
|---|---|---|
| Client → Ticketing / Billing via the Gateway | Sync (REST) | The user waits for the answer (a hold, a payment, a list). |
| Ticketing / Billing → Gateway JWKS | Sync | Keys are needed to verify a token; they are cached, so the call is rare. |
| Ticketing → G2 `GET /events/{id}` | Sync | Only when the local copy is missing and the user is waiting; guarded by retry and a circuit breaker (section 3.1). |
| Ticketing → G5 `GET /venues/{id}` | Sync | Places publishes no venue messages; once per event. |
| G2 → Ticketing `GET .../sales` | Sync | G2 must know the current sales **before** it lowers `maxTickets` or moves an event; an event would arrive too late to stop it. It calls through the Gateway with the promoter's token (section 1.5). |
| Ticketing ↔ Billing (saga, returns) | Async | Each service changes its own data and the other reacts. Neither must fail because the other is down, and the outbox delivers once it is back. |
| G2 → Ticketing (event changes) | Async | Keeps the local copy current without coupling the sale to G2's availability. |
| G5 → Billing (bookings) | Async | A booking creates a charge in another service. |
| Billing → G2 (`VenueChargePaid`) | Async | Same reason, in the other direction. |
| Ticketing → G1 (`TicketsIssued`, `TicketsCancelled`) | Async | Reviews keeps its own list of who attended an event; it must not depend on Ticketing being up when a review is written. |
| Ticketing, Billing → `system.logs` | Async | Log shipping must never slow down or fail a request. |

Ticketing and Billing never call each other over HTTP.

### Exchanges, keys and consumer groups

**Why RabbitMQ.** We use RabbitMQ instead of the class default (Kafka) because the shared broker is Group 4's; compared with Kafka it gives per-message acknowledgement and broker-side dead-lettering, so a failing message does not block the ones behind it.

Group 4 runs one RabbitMQ broker for all groups (Amazon MQ in production; a copy with the same users and permissions in our compose, [`rabbitmq/`](https://github.com/FEUP-DevOps-26-27/group3/tree/main/services/rabbitmq)). In RabbitMQ terms ([`messages.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/messages.ts), [`on-message.decorator.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/on-message.decorator.ts)):

- Each producer owns one durable **topic exchange**: `ticketing.events`, `billing.events`, G2's `events`, G5's `places`.
- The **routing key is the message type**, e.g. `TicketsIssued`.
- Each consumer service declares **one durable quorum queue per message type**, named `<prefix>.<type>`, e.g. `g3.billing.TicketsIssued`. **The queue is the consumer group**: every instance of the service reads from the same queue and each message goes to one of them (competing consumers), while each other service gets its own copy through its own queue.
- Each queue dead-letters to `<prefix>.dlx` into `<queue>.dlq` (section 3).
- Messages use the envelope agreed between the groups: `{ messageId, type, occurredAt, schemaVersion, payload }` ([`contracts.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/contracts.ts)).

*Table 6: Messages Group 3 produces or consumes.*

| Exchange | Routing key (type) | Producer | Consumer queue (consumer group) | Why this consumer |
|---|---|---|---|---|
| `ticketing.events` | `ReservationCreated` | Ticketing | `g3.billing.ReservationCreated` | Billing's reservation copy |
| `ticketing.events` | `ReservationExpired` | Ticketing | `g3.billing.ReservationExpired` | Refuse payment for an expired hold |
| `ticketing.events` | `ReservationCancelled` | Ticketing | `g3.billing.ReservationCancelled` | Same, for a cancelled hold |
| `ticketing.events` | `TicketsIssued` | Ticketing | `g3.billing.TicketsIssued` | Capture and invoice (saga) |
| `ticketing.events` | `IssueRefused` | Ticketing | `g3.billing.IssueRefused` | Release the authorisation (compensation) |
| `ticketing.events` | `TicketsCancelled` | Ticketing | `g3.billing.TicketsCancelled` | Refund and credit note |
| `ticketing.events` | `TicketsIssued`, `TicketsCancelled` | Ticketing | `g1.tickets` (Group 1) | Reviews' list of attendees ([`config.py`](https://github.com/FEUP-DevOps-26-27/Group-1/blob/main/src/review_service/config.py)) |
| `billing.events` | `PaymentAuthorised` | Billing | `g3.ticketing.PaymentAuthorised` | Issue the tickets (saga) |
| `billing.events` | `PaymentCaptured`, `AuthorisationReleased`, `RefundCompleted`, `VenueChargeCreated` | Billing | none in Group 3 | Published for other groups and for audit |
| `billing.events` | `VenueChargePaid` | Billing | none yet | Meant for Group 2, which agreed with us on 9 December not to wait for it in this delivery (section 6) |
| `events` | `EventPublished`, `EventPostponed`, `EventPlaceChanged`, `EventUpdated`, `EventCancelled`, `EventCompleted` | Events (G2) | `g3.ticketing.<type>` | Event copy (section 1.3) |
| `places` | `BookingConfirmed`, `BookingCancelled` | Places (G5) | `g3.billing.<type>` | Venue charges |
| `system.logs` | `g3.<service>.<level>` (`warn`, `error`) | Ticketing, Billing | `g4.users.system-logs` (Group 4) | Log aggregation (section 4.2) |

Group 2 calls the sales endpoint through the Gateway with the promoter's token ([`tickets-client.ts`](https://github.com/FEUP-DevOps-26-27/Group-2/blob/main/services/event-service/src/adapters/clients/tickets-client.ts)). No other group consumes `PaymentCaptured` or `RefundCompleted` at the moment.

**One queue per type, not one queue per service.** A single queue per service bound to all keys would also work. We chose one per type so that a poison message of one type (dead-lettered after 3 attempts) never delays the others, and the management UI shows the backlog of each message type separately.

**Demo.** `scenarios/run.sh trace` shows both: the synchronous calls through the Gateway in its log and ours, and the messages each service sent (`PaymentAuthorised` from Billing, `TicketsIssued` from Ticketing) with the same correlation id (section 4.2).

## 1.5 Security design

*Slides: DCN_lect5 (Security: API Gateway, access tokens, JWT, OAuth 2.0).*

### How users authenticate

Users sign in with Group 4's Users service, through the Gateway, which returns a **JWT signed with RS256**. The token carries `sub` (the user id), `roles` (comma-separated: `client`, `promoter`, `admin`), `iss` (the Gateway) and `aud` (`dcn-event-platform`). The client sends it as `Authorization: Bearer <token>` on every request.

### Where tokens are validated: both

The Gateway checks the token before routing, and **each of our services checks it again** ([`jwks-token-verifier.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/jwks-token-verifier.ts)): signature against the Gateway's public keys (`/.well-known/jwks.json`, cached, re-read when a new key id appears), algorithm `RS256` only, issuer and audience. A guard on every route ([`access.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/access.ts)) answers **401** without a valid token and **403** when the route needs a role the token lacks. Ownership (my reservation, my invoice, my event) is checked in the service code and also answers 403.

Checking in both places is defence in depth: our services are reachable on their own public URLs, so if they trusted the Gateway alone, anyone who found those URLs could skip it.

### Roles and operations

| Role | May call |
|---|---|
| Any signed-in user (`client`) | Availability; reserve, see and cancel own reservations; own tickets and returns; pay own reservations; own payments and invoices |
| `promoter` | All of the above, plus: set ticket types of own events; sales of own events; own venue charges and paying them |
| `admin` | All venue charges |
| Group 2's Events service | Sales of an event, with the token of the promoter who is changing it (through the Gateway); or, on the internal port only, with `X-Service-Name: events` |

The full mapping is in Table 2.

### Alternative considered

Delivery 1 designed the opposite: the Gateway verifies the token and forwards the identity as `X-User-Id` and `X-User-Roles` headers, which the services trust. It is simpler (no keys in the services), but **anyone who can reach a service directly can send those headers** and become any user. Group 4 also chose not to forward them (integration guide, 12 December). We therefore verify the JWT ourselves and ignore any `X-User-*` header.

**Calls from Group 2.** Group 2 reads an event's sales only while a promoter is changing that event, so the call always happens on behalf of that promoter. In production Group 2 **forwards the promoter's own JWT** through the Gateway, and the normal rule applies: the promoter must own the event. We considered three alternatives:

- a **service token** for Group 2: it needs Group 4 to issue tokens to services, and one more secret for Group 2 to keep;
- **publishing the internal port** and restricting it to Group 2's IP address in the server's firewall: it depends on Group 2 having a fixed address, and one mistake in the firewall would let anyone send `X-Service-Name` from the internet;
- **forwarding the promoter's token** (chosen): no new port, no new secret, and the call can never read the sales of an event the promoter does not own.

The **internal listener** stays for deployments where Group 2's service runs on the same private Docker network as ours (the integrated compose file, section 5.3): only on that port, which is never published, is `X-Service-Name` accepted, and only for the routes that list that service ([`internal-listener.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/internal-listener.ts)). On the public port the header is ignored.

### What can go wrong, and what we did

| Threat | Mitigation |
|---|---|
| Forged identity headers | Ignored; identity comes only from the verified token. |
| Forged or tampered token, `alg: none`, wrong signer | Signature checked against Group 4's keys, `RS256` only, issuer and audience checked. |
| Expired or stolen token | `exp` is enforced; tokens are short-lived (Group 4). A stolen valid token cannot be revoked by us; this is a known limitation. |
| User reads another user's data | Ownership checked in every query and command (403). |
| Promoter changes another promoter's event | Promoter role **and** ownership of the event required. |
| Group 4 rotates its keys | Unknown key id → keys re-read, no restart. |
| JWKS unreachable | Cached keys keep working; without them, requests are refused (fail closed). |
| Another service impersonated with `X-Service-Name` | Only on the internal port, which is not published; in production Group 2 uses the promoter's token instead. |
| SQL injection or a compromised service account | Prisma uses parameters; the service's database user cannot change the schema; Billing's ledger tables are append-only through triggers. |
| Metrics leak route names and load | `/metrics` answers 404 on the public URLs ([`Caddyfile`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/Caddyfile)). |
| Secrets leaked in the repository | Section 2.4. |

Group 4 also has a `venue-manager` role, used by Group 5 to create venues; none of our routes needs it.

**Demo.** `scenarios/run.sh access` signs in a `client` and a `promoter` through `POST /users/login` and prints the `sub`, `roles` and `iss` claims of each token, decoded locally.

---

# 2. Implementation

## 2.1 Operations

Every operation in Table 2 is implemented. Code per operation:

| Service | Controllers | Business logic |
|---|---|---|
| Ticketing | [`events.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/events.controller.ts), [`reservations.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/reservations/reservations.controller.ts), [`tickets.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/tickets/tickets.controller.ts) | `catalogue.service.ts`, `reservations.service.ts`, `tickets.service.ts` |
| Billing | [`payments.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/payments/payments.controller.ts), [`invoices.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/invoices/invoices.controller.ts), [`venue-charges.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/venue-charges/venue-charges.controller.ts) | `payments.service.ts`, `invoices.service.ts`, `venue-charges.service.ts` |

Payments use a fake provider ([`payment-provider.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/src/provider/payment-provider.ts)) behind an interface: every card token is approved except those starting with `tok_decline`. A real provider would replace one class.

**Demo (step a).** The teachers pick 3 operations from Table 2; we run them through the Gateway. `scenarios/run.sh seed` leaves an event on sale with two tickets sold, so every query has data. The scripts also cover the rules behind the operations:

- `payment-problems`: a declined card answers `402` and the reservation stays held; the same request sent twice with the same `Idempotency-Key` returns the same payment; a second payment for a paid reservation, or a payment for a cancelled one, answers `409`.
- `last-ticket`: two reservations at the same moment for the last ticket give one `201` and one `409`, and nothing is oversold; asking for more tickets than are left answers `409`.
- `event-cancelled`: Group 2 cancels the event, and every ticket is cancelled and refunded with no further request.

## 2.2 OpenAPI specification

*Slides: DCN_lect3b_OpenAPI.*

Each service has an OpenAPI 3 file, generated from the code so that it cannot drift from it: [`apps/ticketing/openapi.json`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/openapi.json) and [`apps/billing/openapi.json`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/openapi.json) (`npm run openapi:export`, [`export-openapi.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/scripts/export-openapi.ts)). CI regenerates them and **fails if the committed files differ** ([`ci.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/ci.yml), step "OpenAPI specs are up to date"). Every error response is an RFC 9457 problem details body, documented with its status ([`problem-details.filter.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/errors/problem-details.filter.ts)).

Each file lists its `servers`: the service's own URL, Group 4's Gateway and `localhost`. `/health/ready` documents both answers, `200` and `503` with the state of each check.

**Demo (step b).** Validate the files (`npx @redocly/cli lint` or any validator), then call the 2 endpoints picked by the teachers and compare path, status and body with the file.

## 2.3 Security implementation

Implements section 1.5: [`access.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/access.ts) (guard, 401/403), [`jwks-token-verifier.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/jwks-token-verifier.ts) (token check), ownership checks in each service, unit tests in [`access.spec.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/access.spec.ts) and [`jwks-token-verifier.spec.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/auth/jwks-token-verifier.spec.ts).

**Demo (step c).** `scenarios/run.sh access`, through the Gateway:

1. no token: `GET /tickets/me` and `GET /invoices/me` → **401**;
2. a `client`, who lacks the `promoter` role: `PUT .../ticket-types`, `GET .../sales` and `GET /venue-charges` → **403**;
3. someone else's data: the promoter reads the client's reservation → **403**;
4. the right user: the client reads and cancels their reservation (`200`, `204`); the promoter reads the sales and the venue charges → **200**.

## 2.4 Secrets management

*Slides: Aula 5 (secrets).*

- **No secret in the repository or its history.** Passwords are read from environment variables. Locally, `npm run env:init` ([`env-init.mts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/scripts/env-init.mts)) creates `services/.env` with random passwords from [`services/.env.example`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/.env.example), which lists every variable compose needs. `.env` is in [`.gitignore`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/.gitignore). The compose file has no default passwords: a missing variable stops it with "run npm run env:init". Each app also has its own `.env.example` for running outside Docker, and production uses [`prod.env.example`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/prod.env.example) (filled on the server only).
- **CI** generates throwaway passwords in the job itself ([`ci.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/ci.yml)); deployment credentials are GitHub Actions secrets.
- **Group 4's broker credentials** exist only in the server's `.env`.
- **Scanner.** gitleaks scans the full history on every push and pull request ([`secret-scan.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/secret-scan.yml)). It reported 3 findings in old commits, none of them a secret; each is ignored by its exact fingerprint (commit, file, rule, line) in [`.gitleaksignore`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.gitleaksignore), with the reason next to it: a RabbitMQ `guest` password hash used only locally and since removed, an example token in a generated README badge, and an example `Idempotency-Key` UUID in the Delivery 1 report. Ignoring by fingerprint, not by file or commit, means a new secret in the same file is still reported.

**Demo (step g).** `gitleaks git -v` over the full history in a fresh clone: no leaks found. Show `.gitignore`, `.env.example` and `.gitleaksignore`.

## 2.5 Containers and deployment

*Slides: Aula 6 (Dockerfiles, images, Compose, volumes).*

- **One Dockerfile per service** ([`ticketing/Dockerfile`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/Dockerfile), [`billing/Dockerfile`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/billing/Dockerfile)): builds the service inside the image, drops development dependencies, runs as the unprivileged `node` user, and applies pending migrations as the schema owner before starting the service as its least-privilege user.
- **One documented command** ([README](https://github.com/FEUP-DevOps-26-27/group3/blob/main/README.md), "Quick start"): from a fresh clone,

  ```bash
  cd services
  npm run env:init
  docker compose up -d --build
  ```

  `env:init` is the "fill in the `.env`" step. Compose ([`docker-compose.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/docker-compose.yml)) starts both services, both databases, a local copy of Group 4's RabbitMQ, Prometheus and Grafana, in order, with health checks. A service started without its `.env` stops with the list of missing variables; it never falls back to example values.
- **Persistent data in named volumes**: `ticketing-db-data`, `billing-db-data`, `rabbitmq-data`, `prometheus-data`, `grafana-data`.

**Demo.** Fresh clone → the commands above → `docker compose ps` all healthy. Create a ticket type and a paid invoice, `docker compose down` (never `-v`), `docker compose up -d`, and show they are still there. (Not a reservation: holds expire after 10 minutes.)

### Production deployment

*Slides: Aula 6 (Compose); Lecture 10 (deployment).*

The same compose file runs in production on one **AWS EC2 instance**, with the overrides in [`docker-compose.prod.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/docker-compose.prod.yml):

- **Images** come from GitHub Container Registry (ARM, tagged with the commit), not built on the instance.
- **HTTPS.** [Caddy](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/Caddyfile) is the only container with open ports (80 and 443). It gets and renews the certificates for `ticketing.13-53-98-231.sslip.io` and `billing.13-53-98-231.sslip.io` (sslip.io turns the IP address into a hostname, so no domain had to be bought).
- **Nothing else is public.** `/metrics` answers `404` from the internet; the databases have no published ports; Prometheus and Grafana listen only on the instance's localhost and are reached through an SSH tunnel.
- **Broker.** Group 4's Amazon MQ, over `amqps`; the local RabbitMQ does not run.
- **Secrets** live only in the instance's `.env`, filled in from [`prod.env.example`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/prod.env.example).
- **Continuous delivery.** [`cd.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/cd.yml) runs when CI passes on `main`: it copies the compose files over SSH, pulls the images of that commit, restarts the stack, waits until every service is healthy, then removes the images no container uses (without that, the 20 GB disk filled up after about ten deploys). Deploys run one at a time.

**The instance** is a `t4g.small` (2 vCPUs, 2 GiB of memory, ARM) running Amazon Linux 2023 in `eu-north-1` (Stockholm), the region of Group 4's Gateway. Its address, 13.53.98.231, is an **Elastic IP**: it survives a stop and start, so our sslip.io URLs and Group 4's routes keep working.

**Why a virtual machine with Docker Compose.** We compared three options on cost and on the effort to operate them:

| Option | Cost (list prices in `eu-north-1`, December 2026) | Effort and fit |
|---|---|---|
| **EC2 with Docker Compose** (chosen) | 0.0172 USD per hour for the instance and 0.005 for its public IPv4 address: about 16 USD per month, plus the disk | One machine to look after. The compose file we use locally also runs in production, with a few overrides. |
| Kubernetes (EKS) | 0.10 USD per hour for the control plane alone: about 73 USD per month, before any worker node | Adds replicas, rolling updates and recovery from a failed node, but also manifests, an ingress and cluster upgrades to maintain. |
| Serverless functions (Lambda) | Paid per request, so close to zero with little traffic | Does not fit the services as they are: they keep a connection open to RabbitMQ, check the outbox every 500 ms and run expiry jobs. They would have to be redesigned. |

For two services with little traffic, the extra cost and work of Kubernetes buy availability the project does not need. The price of our choice is a **single point of failure**: if the instance stops, both services and their databases stop, and a deployment interrupts each service for a few seconds while its container is replaced. Both services are already container images, so they could move to Kubernetes without changing their code.

**What we pay.** The instance is included in the free tier, through the [T4g free trial](https://repost.aws/articles/ARi_gf6vo6TuqNtMQdiYPKyA/announcing-amazon-ec2-t4g-free-trial-extension): 750 hours of `t4g.small` per month, enough to run one instance all month, until 31 December 2026. The trial covers instance hours only, not the public IPv4 address or the disk. After it ends, the instance costs the list price in the table.

## 2.6 Asynchronous messaging

*Slides: Aula 8 (topics, keys, consumer groups).*

Implemented as in section 1.4, Table 6: [`messaging.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/messaging.module.ts) (exchanges, dead-letter queues), [`on-message.decorator.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/on-message.decorator.ts) (queues, bindings, retries), [`outbox.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/outbox/outbox.module.ts) (publishing). In production the services connect to Group 4's broker over `amqps`; `/health/ready` reports the broker.

**Demo (step d).** `POST /reservations` (Ticketing) → message `ReservationCreated` on `ticketing.events` → Billing consumes it from `g3.billing.ReservationCreated`, and `POST /payments` for that reservation is accepted, which proves Billing's copy exists. The purchase then crosses the broker twice more (`PaymentAuthorised`, `TicketsIssued`), visible in the logs with one correlation id (`scenarios/run.sh trace`). A second example: in `scenarios/run.sh event-cancelled`, Group 2's `EventCancelled` makes Ticketing cancel the tickets, and Ticketing's `TicketsCancelled` makes Billing refund them.

## 2.7 Continuous integration and delivery

*Slides: Lecture 9 (CI with GitHub Actions).*

[`ci.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/ci.yml) runs on **every push to any branch and every pull request**:

1. lint (oxlint) and format check (Prettier);
2. unit tests **with coverage; the job fails below 50%** of lines, statements, functions or branches ([`jest.config.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/jest.config.ts), `coverageThreshold`), then the end-to-end tests;
3. build of both services and the OpenAPI check;
4. migrations applied to an empty PostgreSQL and compared with the Prisma schema;
5. **Docker image build** of each service;
6. on `main` only, images pushed to GitHub Container Registry.

[`cd.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/.github/workflows/cd.yml) deploys to the server when CI passes on `main`.

**Evidence of the gate.**

- A run that **failed the gate** on a failing test: https://github.com/FEUP-DevOps-26-27/group3/actions/runs/49369210958 (pull request #86: `test:cov` failed on 1 of 223 tests).
- The same pull request after the fix, green: https://github.com/FEUP-DevOps-26-27/group3/actions/runs/49369628137.
- Latest runs on `main`: https://github.com/FEUP-DevOps-26-27/group3/actions?query=branch%3Amain

**Demo (step g).** Open the latest run on `main` (green) and run 49369210958 (red on the test step).

## 2.8 Project management on GitHub

- Work is tracked in **issues with assignees**: https://github.com/FEUP-DevOps-26-27/group3/issues
- Changes reach `main` through **pull requests**, each linked to an issue (`Closes #N`): https://github.com/FEUP-DevOps-26-27/group3/pulls?q=is%3Amerged
- Commit messages follow Conventional Commits (`feat(ticketing): ...`, `fix: ...`).

Figures on 21 December 2026:

- **52 issues**, every one with an assignee (1 still open).
- **49 merged pull requests**: 28 into `main`, the others into feature branches that then reached `main` through their own pull request.
- Of the 32 changes on `main`'s first-parent history, **28 came through a pull request (88%)**. The 4 direct commits are the initial commit, the import of the Delivery 1 report, a README edit and one Jest configuration fix.
- **Every member has commits on `main`** (non-merge commits): Eduardo Pio 37, Eduardo Miranda 23, António 10, Diogo 4, Pedro 1 (the demo scripts, #87).

**Demo (step g).** Show the issue list with assignees and the merged pull requests.

---

# 3. Resilience patterns

*Slides: DCN_lect5 (Resiliency: circuit breaker, timeout, retry, bulkhead); DCN_lect6 (transactions).*

The two patterns protect against **different dependencies failing in different ways**: 3.1 against the message broker being down while we change data, 3.2 against another group's HTTP service being down or slow during a request.

**Where we cause the failures.** Stopping a container of the shared deployment would break every group's demo, so the failures are caused on Group 4's integrated compose (section 5.3): the same images of every group, on one machine. The scripts `scenarios/run.sh broker-down` and `scenarios/run.sh events-down` stop the container, show the behaviour, and start it again.

## 3.1 Transactional outbox against the broker being down

**Failure.** RabbitMQ (Group 4's broker) is unreachable: it is down, restarting, or the network to Amazon MQ fails, while a user reserves, pays or returns a ticket.

**What happens.** The change and its message are written in **one database transaction** (`outbox_message`). The request succeeds even with the broker down: the reservation is held and the user gets `201`. A relay reads unpublished rows **every 500 ms, in batches of 50**, and publishes them **only while connected**; when the broker comes back, every pending message goes out in order of creation and the other service reacts. Nothing is lost and nothing is published for a change that was rolled back. The service stays **ready** while the broker is down (`/health/ready` shows the broker `DOWN` but non-critical), so the Gateway keeps routing to it.

**Where.** [`outbox.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/outbox/outbox.module.ts) (relay), `shared/outbox.ts` in each service (writing in the transaction), the `outbox_message` table in each schema, [`messaging.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/messaging.module.ts) (`BrokerReadinessCheck`, non-critical; reconnection).

**Why this pattern and these settings.** The alternative, publishing straight after saving, either loses the message when the broker is down (the change is saved, the saga never continues) or fails the user's request. Distributed transactions across the database and the broker are not available and are what the saga avoids (DCN_lect6). 500 ms keeps the saga fast for the user who is polling the reservation; 50 rows per batch keeps each transaction short. `FOR UPDATE SKIP LOCKED` lets several instances share the outbox without sending a message twice; if a crash still causes a duplicate, the consumer recognises the message id.

**Related.** A message whose handler keeps failing is retried 3 times, then moved to its dead-letter queue (`<queue>.dlq`), so it does not block the queue (section 1.4).

**Demo (step e).** `scenarios/run.sh broker-down`:

1. the broker container stops;
2. the client reserves → `201`; Ticketing's outbox shows `ReservationCreated waiting`;
3. a payment → `422 unknown-reservation`: Billing has not heard of the reservation yet;
4. the broker starts again → within seconds the outbox shows `ReservationCreated published`, and the payment and the tickets go through.

## 3.2 Timeout, retry with backoff and circuit breaker on calls to other groups

**Failure.** Group 2's Events service or Group 5's Places service is down (no answer, connection refused) or slow (no answer within 2 s), while Ticketing needs an event it has not copied yet, or a venue's address.

**What happens.**

- **Selling goes on** for every event Ticketing already knows: it uses its local copy (section 1.3) and never calls Group 2 during a sale.
- **Timeout:** each attempt is aborted after **2 s**, so a slow dependency cannot hold a user's request.
- **Retry:** up to **3 attempts**, with exponential backoff and jitter (about 100–200 ms, then 200–400 ms), **only** for failures that may pass: no answer, timeout, 5xx, 429. A 404 is an answer and is not retried.
- **Circuit breaker:** one per dependency, so Places being down never blocks calls to Events. After **5 failed calls in a row** it **opens**: calls fail at once, without touching the network, for **30 s**; then one trial call is let through (**half-open**); if it succeeds the circuit **closes**. Each change is logged (`Circuit changed`, with `upstream` and `state`).
- **Fallback:** a reservation for an event we do not know answers `422 unknown-event`; a venue that cannot be read leaves the event without an address until the next update.

**Where.** [`retry.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/resilience/retry.ts), [`circuit-breaker.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/resilience/circuit-breaker.ts), used in [`upstream.client.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/upstream.client.ts); tests in [`retry.spec.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/resilience/retry.spec.ts), [`circuit-breaker.spec.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/resilience/circuit-breaker.spec.ts), [`upstream.client.spec.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/apps/ticketing/src/events/upstream.client.spec.ts).

**Why these settings.** 2 s is far above a normal lookup and short enough for a user to wait through three attempts (about 7 s in the worst case). Three attempts absorb a restart or a lost packet without multiplying load on a dependency that is really down; jitter avoids every caller retrying at the same instant. Without the breaker, every request during an outage would still wait for the retries and keep hammering the failing service; 5 failures in a row is unlikely by chance, and 30 s is about the time a container takes to restart.

**Demo (step e).** `scenarios/run.sh events-down`:

1. Group 2's Events container stops;
2. a client buys a ticket for a known event: reserve, pay, tickets issued, as if nothing happened;
3. seven reservations for an event Ticketing does not know, each timed: the first ones retry and fail (`422`); after the fifth the log says `Circuit changed ... OPEN`, and the next ones fail at once, without calling Events;
4. Events starts again; after 30 s one trial call succeeds and the log shows `HALF_OPEN`, then `CLOSED`.

---

# 4. Observability patterns

*Slides: DCN_lect5 (Observability: health check API, log aggregation, distributed tracing, application metrics); Lecture 9 (Prometheus and Grafana).*

## 4.1 Application metrics and dashboards

- **Metrics.** Each service exposes `GET /metrics` (Prometheus format) with ([`http-metrics.middleware.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/metrics/http-metrics.middleware.ts), [`metrics.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/metrics/metrics.module.ts)):
  - `http_requests_total`: request counter;
  - `http_request_errors_total`: error counter (status 400 and above);
  - `http_request_duration_seconds`: latency histogram;
  
  all labelled with `method`, `route` (the route pattern, never the raw URL, so ids do not create new series) and `status_code`, plus Node.js process metrics. Recording happens when the response is sent, so a 401 from the guard or a 500 from the error filter is counted with its real status.
- **Scraping.** Prometheus scrapes both services every 15 s ([`prometheus.yml`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/observability/prometheus.yml)).
- **Dashboard.** Grafana loads the dashboard at start-up from the repository ([`services.json`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/observability/grafana/provisioning/dashboards/services.json)): one series per service for requests per second, error ratio (4xx and 5xx) and p95 latency, plus errors per second by route and status (to see which route fails), event-loop lag and memory. Every series carries a `service` label added by the metrics module.
- **Why Prometheus and Grafana.** They are the class defaults; pull-based scraping needs no agent in the services, and both run locally in compose at no cost.

**Demo (step f).** Grafana of the deployed system open through the SSH tunnel (`demo-grafana`), last 15 minutes, refresh 5 s. Run `scenarios/run.sh access` and `scenarios/run.sh payment-problems` against it (`DEMO_TARGET=aws`): they send successful requests and failing ones (401, 402, 403, 409, 422). The request rate, the error ratio and the errors per route rise for each service.

## 4.2 Log aggregation with a correlation id

**Pattern.** Log aggregation (DCN_lect5), with a correlation id carried across services and messages.

**Question it answers for an operator:** *"This request failed or never completed. Which services did it go through, and where did it fail?"*

**How.**

- Logs are **structured JSON** (pino), one line per event, with `service`, `level`, `msg` and the context fields ([`logging.module.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/logging/logging.module.ts)).
- Each request has a **correlation id**: the `X-Correlation-Id` header if the caller sent one, otherwise a new UUID. It is returned in the response, written on every log line of the request ([`correlation-id.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/logging/correlation-id.ts), [`request-correlation-id.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/logging/request-correlation-id.ts)), **stored in the outbox row** and sent as a header on every message, so the consumer logs the same id and passes it on to the messages it publishes.
- **Aggregation.** Every warning and error is also published to Group 4's `system.logs` exchange, with routing key `g3.<service>.<level>` and the `LogRecord` message agreed with Group 4 (`group`, `service`, `level`, `correlationId`, and the request's method, path, status and duration) ([`log-shipping.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/logging/log-shipping.ts), [`messaging.service.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/messaging/messaging.service.ts)). Group 4's Users service reads the logs of every group from that exchange and keeps them for 7 days; an admin finds every record of one request with `GET /admin/audit?category=log&q=<correlation id>`, or on the *System logs* tab of Group 4's admin page ([Group 4's broker README](https://github.com/FEUP-DevOps-26-27/group4/blob/main/dcn_architecture/local-broker/README.md#log-records-systemlogs)). We send only warnings and errors, not one record per request, because that is Group 4's rule: the shared queue has a size limit. Locally, `docker compose logs` gathers both services.

**Demo (step f).** `scenarios/run.sh trace`, on Group 4's integrated compose:

1. a purchase with `X-Correlation-Id: demo-<uuid>`: the logs of the Gateway, Ticketing and Billing, filtered by that id, show every step, and both outboxes show the messages sent because of it (`PaymentAuthorised` from Billing, `TicketsIssued` from Ticketing);
2. a request that fails: with Group 2's Events stopped, a reservation for an unknown event answers `422` to the client, and the same id in the logs shows `Upstream call failed` towards Events. The operator learns that Group 2 caused it, which the client's answer alone does not say;
3. on the deployed system, the same question answered in one place: Group 4's *System logs* page, searched by the correlation id of the failed request, shows the warning from Ticketing next to the records of the other services it touched.

**Also available: health checks.** `/health/live` and `/health/ready` with the database and the broker ([`health.controller.ts`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/services/libs/common/src/health/health.controller.ts)), used by compose to start services in order and by the CD to wait until a new version is healthy. `scenarios/run.sh database-down` stops Billing's database: Billing's readiness answers `503` while Ticketing stays `200`, and Billing recovers without a restart once the database is back.

---

# 5. Integration

*Slides: DCN_lect5 (API Gateway); Lecture 10 (deployment).*

## 5.1 End-to-end scenario

A promoter creates an event and sells it; a client buys two tickets and returns one. It crosses all five groups, through Group 4's Gateway with tokens from Group 4's Users service, against the real services and with no mocks. Script: [`scenarios/end-to-end.sh`](https://github.com/FEUP-DevOps-26-27/group3/blob/main/demo/scenarios/end-to-end.sh) (`scenarios/run.sh end-to-end`; `DEMO_TARGET=aws` for the deployed system).

1. **Users (G4).** The promoter and the client sign in: `POST /users/login` → JWT with their roles.
2. **Events (G2).** The promoter creates an event: `POST /events` → `201`.
3. **Events (G2) and Places (G5).** The promoter books a venue for it: `PUT /events/{eventId}/place`; Places publishes `BookingConfirmed` on `places`.
4. **Billing (G3).** Billing consumes `BookingConfirmed` (`g3.billing.BookingConfirmed`) and creates the venue charge: `GET /venue-charges?eventId=…` shows it. The promoter pays it: `POST /venue-charges/{chargeId}/payments` → `201`; Billing publishes `VenueChargePaid` on `billing.events`.
5. **Events (G2) → Ticketing (G3).** The promoter publishes the event: `POST /events/{eventId}/publish` → `204`; Group 2 publishes `EventPublished`, Ticketing stores its copy and reads the venue from Places (`GET /venues/{placeId}`). The promoter sets two ticket types: `PUT /ticketing/events/{eventId}/ticket-types` → `200`.
6. **Ticketing (G3).** The client checks `GET /ticketing/events/{eventId}/availability` and reserves two tickets: `POST /reservations` → `201`; `ReservationCreated` on `ticketing.events`.
7. **Billing ↔ Ticketing (G3), through the broker.** The client pays: `POST /payments` → `202`; `PaymentAuthorised` → Ticketing issues the tickets → `TicketsIssued` → Billing captures the payment and issues the invoice. The client polls `GET /reservations/{reservationId}` until `CONFIRMED`.
8. The client reads a ticket, `GET /tickets/{ticketId}`, with the event from Group 2 and the venue from Group 5, and the invoice, `GET /invoices/{invoiceId}`.
9. The client returns one ticket: `POST /tickets/{ticketId}/return` → `202`; `TicketsCancelled` → Billing refunds 25.00 EUR and issues a credit note: `GET /payments/{paymentId}` and `GET /invoices/me?type=credit-note`.
10. The promoter reads the sales: `GET /ticketing/events/{eventId}/sales` → General: 2 sold, 1 returned, 79 available.
11. **Reviews (G1).** The client tries to review the event: `POST /reviews` → `422`, because reviews open only after the event ends.

The script checks every answer and stops at the first one it did not expect.

## 5.2 Shared infrastructure

- **Gateway (G4).** External requests reach us only through Group 4's Gateway (https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com), which forwards our route prefixes (Table 1). Group 4 confirmed on 14 December that the Gateway already calls our deployed services.
- **Users (G4).** Tokens are issued by Group 4's Users service and verified by us (section 1.5).
- **Broker (G4).** Our services connect to Group 4's RabbitMQ (Amazon MQ, `amqps`) with their own users `g3-ticketing` and `g3-billing`, which may only publish to our exchanges and `system.logs` and create queues starting with our prefixes.

**Demo.** Every scenario sends its requests through the Gateway with tokens from the Users service. A single call: `curl -H "Authorization: Bearer $TOKEN" https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com/tickets/me` → `200`; without the token, the Gateway itself answers `401`.

## 5.3 Integrated deployment

*Slides: Aula 6 (Compose); Lecture 10 (deployment).*

The integrated system starts from two shared configurations:

- **The shared deployment** on AWS: every group's services behind Group 4's Gateway and broker, where the end-to-end scenario runs. The teachers confirmed (e-mail of 15 December) that this environment satisfies this item.
- **Group 4's integrated compose**, `compose.integration.yaml` in Group 4's repository: one `docker compose up` starts the Gateway, Users and broker of Group 4 and the services of Groups 1, 2, 3 and 5, built from each group's repository. Our part is described in Group 4's [`integration/g3.yaml`](https://github.com/FEUP-DevOps-26-27/group4/blob/main/integration/g3.yaml), which builds our services from a fixed commit of this repository ([`compose.integration.yaml`](https://github.com/FEUP-DevOps-26-27/group4/blob/main/compose.integration.yaml)). The failure scenarios (sections 3 and 4.2) run there, so stopping a container affects no other group.

> **TODO (group):** `integration/g3.yaml` pins commit `f6205ef` (14 December), 13 commits behind `main`. Ask Group 4 to move it to the latest `main` before the demo, then put the new commit here.

---

# 6. Known limitations

- **Payment provider is fake.** Behind an interface, but no real money flows.
- **G5 failure leaves the venue empty.** If Places is down when an event is published, the venue's address is filled only when the event changes again.
- **Tokens cannot be revoked by us.** We rely on short expiry from Group 4.
- **Venue payment does not gate publishing.** Group 2 publishes an event without waiting for `VenueChargePaid`; both groups agreed on this for the delivery (9 December).
- **A capture that keeps failing is not retried later.** If the payment provider refuses the capture after `TicketsIssued`, the message is retried 3 times and then dead-lettered: the tickets stay valid and the payment stays authorised until someone looks at the dead-letter queue.
- **A completed event leaves open holds.** `EventCompleted` expires the valid tickets but leaves held reservations to their normal 10-minute expiry.
- **Group 2 messages out of order.** If `EventCancelled` or `EventPostponed` arrives before `EventPublished` for the same event, it is logged and dropped, because there is no copy to change yet.
- **End-to-end tests replace the RabbitMQ and Prometheus libraries with test doubles** (CI still starts RabbitMQ); the broker is exercised in the demo and in production, not in the end-to-end tests.

---

# References

- Richardson, C. (2018). *Microservices Patterns*. Manning.
- Class slides: DCN_lect3 (designing a microservice architecture), DCN_lect3b_OpenAPI, DCN_lect4 (inter-service communication), DCN_lect5 (integrating services: API Gateway, resiliency, observability, security), DCN_lect6 (data management), Aula 5 (APIs and secrets), Aula 6 (Docker), Aula 8 (messaging, consumer groups).
- Group 3, Delivery 1 report: `Delivery 1/G3-Tickets-and-Billing.md`.
- Group 4, integration guide for the Gateway, Users and broker (12 December 2026).
- RFC 9457, Problem Details for HTTP APIs.
