#!/usr/bin/env bash
# Resilience 2, circuit breaker: Group 2's Events stops and sales go on.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
local_only
on_sale "Events down demo $RANDOM" '[{"name":"General","price":"25.00","quantity":10}]'
SINCE=$(jq -nr 'now | todate')
now_ms() { jq -n 'now * 1000 | floor'; }
breaker_log() {
  compose logs --no-log-prefix --since "$SINCE" g3-ticketing 2> /dev/null | jq -rR 'fromjson? | select(.msg == "Circuit changed") | .state'
}

step 'Events (Group 2) stops'
stop_service g2-event-api

step 'Selling goes on: Ticketing keeps its own copy of each event'
reserve 1
pay
wait_tickets

step 'Events we do not know need Group 2: three attempts each, until the breaker opens'
for n in 1 2 3 4 5 6 7; do
  BEFORE=$(now_ms)
  reserve_unknown_event
  TOOK=$(($(now_ms) - BEFORE))
  say "reservation $n for an unknown event -> $STATUS in $TOOK ms, breaker $(breaker_log | tail -1 | grep . || echo CLOSED)"
done
[[ $(breaker_log | tail -1) == OPEN ]] || die 'the breaker did not open'
demo_pass 'the breaker is OPEN: the last lookups failed at once, without calling Events'

step 'Events is back: after 30 s one trial call closes the breaker'
start_service g2-event-api
for ((i = 0; i < 70; i++)); do
  reserve_unknown_event
  [[ $(breaker_log | tail -1) == CLOSED ]] && break
  sleep 1
done
[[ $(breaker_log | tail -1) == CLOSED ]] || die 'the breaker did not close'
demo_pass "the breaker went $(breaker_log | tr '\n' ' ')"
passed 'an outage of Events did not stop sales'
