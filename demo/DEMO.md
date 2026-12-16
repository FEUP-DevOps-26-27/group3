# Ticketing and Billing: live demo

## The interactive script

```bash
./live.sh
```

The demo of Ticketing and Billing, on the deployed system. Other groups' services are only used where ours need them, without showing them.

| Menu | What it shows |
|---|---|
| `1` | The whole purchase: availability, reservation, payment, tickets and invoice through the broker, the ticket, a return with its refund and credit note, the promoter's sales and venue charges |
| `2` to `7` | The same steps one at a time, on the event you choose |
| `a` | A declined card: 402, the reservation stays held, another card works |
| `b` | Pay clicked twice: the same Idempotency-Key gives the same payment; a new payment for a paid reservation gets 409 |
| `c` | Two clients want the last ticket: one 201, one 409, nothing oversold |
| `d` | Paying a reservation that was cancelled: 409 |
| `e` | No token or a tampered token: 401; someone else's reservation: 403 (needs a second account) |
| `f` | The event is cancelled after tickets are sold: Ticketing cancels them and Billing refunds them |
| `g` to `j` | The broker, Events or a database goes down, and one request traced through both services. These stop containers, so they only run with `DEMO_TARGET=local` |

Every step waits for Enter before the next one, so you can talk; `q` or Ctrl-C at a step goes back to the menu. A step that fails says why and also returns to the menu. `c` and `f` prepare an event of their own; the others use the chosen event.

One account with the client, promoter and venue-manager roles is enough. The script asks for its token, with the input hidden, or for its email and password if you press Enter. You can also set them before:

```bash
export DEMO_TOKEN=...                   # or DEMO_EMAIL and DEMO_PASSWORD
export DEMO_EVENT='Demo concert 14581'  # chosen at the start; a title or an id
export OTHER_TOKEN=...                  # optional, a second account for the 403
./live.sh
```

Choose an event published after the Places fix of 15 December, such as "Demo concert 14581". Older events show no venue on their tickets.

## Before presenting

- (Optional) `nix develop`. It prints the demo commands and attempts to forward Grafana and Prometheus over SSH.
- Confirm the configured URLs point to the same **test environment** and that its Billing service uses the fake payment provider.
- Have a published test event with a ticket type available for sale. Note the event ID; choose a ticket type in the interactive demo.
- Optionally put an attendee token in the `.env` file and load it before the demo, or enter it at the hidden prompt.
- Open http://localhost:3000 and sign in to Grafana if credentials are available.
- Rehearse the purchase before presenting. It creates persistent records and returns a ticket; it does not automatically remove those records.

## 1. Check the system

Run:

```bash
demo-health
```

**Show:** Billing and Ticketing liveness and readiness, unauthenticated API checks, and Prometheus target status.

**Say:** “Both services respond to health checks, and Prometheus can scrape their metrics. These checks show availability; the purchase flow will exercise the business interaction.”

## 2. Find an event

Run:

```bash
demo-events
```

**Show:** The published events returned by the gateway. Pick a designated test event and have its event ID ready.

**Say:** “An attendee starts with a published event and a ticket type that has availability.”

## 3. Reserve and pay

Run:

```bash
demo-purchase
```

Enter the test event ID, choose an available ticket type, and provide an attendee token if it was not configured. Token input is hidden. The demo uses `tok_ok` by default. Confirm only after checking the configured services and test provider.

**Show:** The availability check, the created reservation ID and the payment ID.

**Say:** “Ticketing holds one ticket while Billing authorizes the payment. The script retries the payment with the same idempotency key and checks that it gets the same payment ID.”

The ticket selector displays ticket types, prices and available quantities. A reservation remains if a later step fails; record its ID for investigation.

## 4. Issue the ticket and invoice

**Show:** The confirmation and invoice checks, followed by the printed ticket and invoice IDs.

**Say:** “The services communicate asynchronously. The test polls until the reservation is confirmed and the payment is captured with an invoice, then retrieves the ticket and invoice.”

A timeout means the expected state was not observed within the polling window; investigate the services and broker rather than presenting it as a pass.

## 5. Return the ticket and refund

**Show:** The ticket return request and the refund check.

**Say:** “Returning the ticket triggers a refund. The test waits until Billing reports a refunded amount.”

The current check verifies that the refunded amount is greater than zero; it does not establish that the exact expected amount was refunded.

## 6. Observe the traffic

Run `demo-grafana` to show the address, then return to Grafana.

**Say:** “These dashboards help us observe request volume, errors and latency while the services are running.”

Dashboard panels and their data need to be checked separately; the terminal demo does not validate them.

## 7. Finish with the last-ticket race (optional)

Use a dedicated test event and ticket type with **exactly one ticket available**, plus an attendee token. Run `demo-locking`, enter the event, select a ticket type with one available ticket, and confirm the test. It sends two reservation requests concurrently; the expected result is one HTTP 201 and one HTTP 409. It checks that availability drops to zero, cancels any reservations it can identify, then checks availability again. Both requests can use the same attendee token.

This demonstrates the effect of concurrency controls, rather than displaying a database lock. Avoid other activity on the test ticket type during the demo. If cancellation fails, the script prints the reservation ID for manual cleanup. A network failure may leave a reservation whose response was never received; check the test environment if a request has an unknown outcome. This scenario has not yet been rehearsed with live fixtures.

## Scenarios with every group

[`scenarios/`](scenarios) runs whole situations through Group 4's Gateway, against the real services of every group and with no mocks. Each one signs in, creates its own event, says what it is doing and stops at the first answer it did not expect. They need `bash`, `curl`, `jq` and, locally, Docker.

| `scenarios/run.sh ...` | What it shows | Rubric |
|---|---|---|
| `end-to-end` | A promoter creates an event, books and pays the venue, and sells tickets; a client buys two and returns one | End-to-end scenario, messaging |
| `access` | 401 without a token, 403 for the wrong role or someone else's data, then the allowed calls | Security |
| `payment-problems` | A declined card, the same request sent twice, a reservation already paid or cancelled | Operations |
| `last-ticket` | Two requests at once for one ticket: one 201, one 409 | Operations |
| `event-cancelled` | Group 2 cancels the event and every ticket is refunded | Messaging, data |
| `broker-down` | The broker stops; the message waits in the outbox and is delivered later | Resilience 1 |
| `events-down` | Group 2 stops; sales go on and the circuit breaker opens, then closes | Resilience 2 |
| `database-down` | `/health/ready` answers 503, then recovers | Health checks |
| `trace` | One correlation id through both services, and the group that made a request fail | Observability 2 |
| `seed` | Leaves one event on sale and one with a single ticket | |
| `all` | Every scenario, without the seed | |

**On this machine (default).** Start Group 4's integrated system once, from a clone of their repository:

```bash
node dcn_architecture/scripts/init-secrets.mjs
docker compose -f compose.integration.yaml up -d --build
```

The scenarios create their own accounts there and give them their roles. The random password is kept in `demo/.env.accounts`, which Git ignores. Group 4's `integration/g3.yaml` builds our services from a fixed commit, so ask them to update it after we change something.

**On the deployed system.** Set `DEMO_TARGET=aws` and the accounts, for example in `demo/.env` (loaded as explained below): `PROMOTER_EMAIL` and `PROMOTER_PASSWORD`, `CLIENT_EMAIL` and `CLIENT_PASSWORD`, or a `PROMOTER_TOKEN` and a `CLIENT_TOKEN`. Optionally add the same for `VENUE_MANAGER`; without it the scenario books a venue that already exists. The scenarios that stop containers are skipped there.

## Additional scenarios

`demo-scenarios` runs cancellation and declined-payment checks with configured test fixtures. Ownership, promoter sales and venue-charge checks require the optional tokens and charge ID in `.env.example`; missing fixtures are reported as skipped. These scenarios also change test records.

For automated use, configure the variables in `.env.example` in your shell and run `./test-purchase.sh` or `./test-scenarios.sh`. The file contains placeholders only. Keep `.env` private and untracked.

## Configure fixture values

Copy `.env.example` to `.env` if needed and edit the placeholders. `.env` is ignored by Git and can contain bearer tokens. Keep it private and never add it to Git. Load the values into your shell explicitly:

```bash
set -a
source .env
set +a
```

Loading `.env` executes shell syntax, so only source a file you trust. The commands do not automatically load it.

The interactive purchase, locking and scenarios commands ask for missing values. Optional scenario tokens are requested only when you choose those checks.
