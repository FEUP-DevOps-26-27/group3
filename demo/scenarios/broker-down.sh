#!/usr/bin/env bash
# Resilience 1, transactional outbox: the broker stops and no message is lost.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
local_only
outbox() { # messages of this reservation in Ticketing's outbox: type and whether it was published
  compose exec -T g3-ticketing-db psql -U ticketing -d ticketing -tA -F ' ' -c \
    "SELECT type, CASE WHEN published_at IS NULL THEN 'waiting' ELSE 'published' END FROM outbox_message WHERE payload->>'reservationId' = '$RESERVATION_ID' ORDER BY created_at"
}
on_sale "Broker demo $RANDOM" '[{"name":"General","price":"25.00","quantity":10}]'

step 'The broker stops'
stop_service broker

step 'The client can still reserve: the message waits in the outbox'
reserve 1
[[ $(outbox) == 'ReservationCreated waiting' ]] || die "unexpected outbox: $(outbox)"
demo_pass "outbox: $(outbox)"
OPTS=(-H "Idempotency-Key: $(new_uuid)")
call 422 client POST /payments "$(payment_json tok_ok)"
OPTS=()
say "Billing has not heard of the reservation: $(body .type)"

step 'The broker is back: the message is delivered and the purchase completes'
start_service broker
for ((i = 0; i < 60; i++)); do
  [[ $(outbox) == 'ReservationCreated published' ]] && break
  sleep 1
done
[[ $(outbox) == 'ReservationCreated published' ]] || die 'the message was not published'
demo_pass "outbox: $(outbox)"
pay
wait_tickets
passed 'the purchase survived a broker outage'
