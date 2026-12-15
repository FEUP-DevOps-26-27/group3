#!/usr/bin/env bash
# Observability 2, correlation id: where did this request fail?
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
local_only
trace_logs() { # every log line of the request, from each service it went through
  local service
  for service in gateway g3-ticketing g3-billing; do
    compose logs --no-log-prefix "$service" 2> /dev/null | jq -rR --arg s "$service" --arg id "$1" '
      fromjson? | select((.correlationId // .req.id) == $id)
      | "\($s): \(.msg // "request") \(if .url then "" else .method // .req.method // "" end) \(.url // .path // .req.url // "") \(.status // .res.statusCode // "")"'
  done
}
trace_messages() { # messages each service sent because of the request
  local service
  for service in ticketing billing; do
    compose exec -T "g3-$service-db" psql -U "$service" -d "$service" -tA -c \
      "SELECT '$service sent ' || type FROM outbox_message WHERE correlation_id = '$1' ORDER BY created_at"
  done
}
on_sale "Trace demo $RANDOM" '[{"name":"General","price":"25.00","quantity":10}]'

step 'A purchase: one id follows it through both services and the broker'
reserve 1
CORRELATION_ID="demo-$(new_uuid)"
say "X-Correlation-Id: $CORRELATION_ID"
pay
ID=$CORRELATION_ID CORRELATION_ID=''
wait_tickets
trace_logs "$ID" > "$TMP/trace"
trace_messages "$ID" >> "$TMP/trace"
sed 's/^/     /' "$TMP/trace"
grep -q '^gateway:' "$TMP/trace" && grep -q 'billing sent PaymentAuthorised' "$TMP/trace" && grep -q 'ticketing sent TicketsIssued' "$TMP/trace" ||
  die 'the id is missing from a step'
demo_pass 'the payment in Billing and the tickets in Ticketing carry the same id'

step 'A request that fails: the same id shows which group caused it'
stop_service g2-event-api
CORRELATION_ID="demo-$(new_uuid)"
reserve_unknown_event
[[ $STATUS == 422 ]] || die "reservation for an unknown event: HTTP $STATUS, expected 422"
demo_pass "POST /reservations as client -> 422 ($(body .type))"
say "X-Correlation-Id: $CORRELATION_ID"
sleep 1
trace_logs "$CORRELATION_ID" > "$TMP/trace"
sed 's/^/     /' "$TMP/trace"
grep -q 'Upstream call failed.*g2-event-api' "$TMP/trace" || die 'the failing call is not in the logs'
demo_pass 'the client only saw a 422; the logs show that the call to Events (Group 2) failed'
start_service g2-event-api
passed 'the correlation id answered where the request failed'
