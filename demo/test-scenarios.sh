#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/output.sh"
: "${EVENT_ID:?Set EVENT_ID to a test event}"
: "${TICKET_TYPE_ID:?Set TICKET_TYPE_ID to a test ticket type}"
: "${E2E_TEST_DATA:?Set E2E_TEST_DATA=yes for a test environment}"
[[ $E2E_TEST_DATA == yes ]] || {
  echo 'E2E_TEST_DATA must be yes' >&2
  exit 2
}
[[ $EVENT_ID =~ ^[a-zA-Z0-9_-]+$ && $TICKET_TYPE_ID =~ ^[a-fA-F0-9-]{36}$ ]] || {
  echo 'Invalid fixture ID' >&2
  exit 2
}
ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
ticketing=${ticketing%/}
billing=${BILLING_URL:-https://billing.13-53-98-231.sslip.io}
billing=${billing%/}
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/auth.sh"
write_auth_config ATTENDEE_TOKEN TOKEN_FILE "$tmp/attendee" || exit 2
call() {
  local auth=$1 method=$2 url=$3 expected=$4 body=${5:-} key=${6:-} status
  local -a opts=(--silent --show-error --connect-timeout 5 --max-time 20 -X "$method" -o "$tmp/response" -w '%{http_code}')
  [[ $auth == none ]] || opts+=(--config "$tmp/$auth")
  [[ -z $body ]] || opts+=(-H 'Content-Type: application/json' --data-binary "@$body")
  [[ -z $key ]] || opts+=(-H "Idempotency-Key: $key")
  status=$(curl "${opts[@]}" "$url") || {
    demo_fail "$method $url connection error" >&2
    return 1
  }
  [[ $status == "$expected" ]] || {
    demo_fail "$method $url: HTTP $status, expected $expected" >&2
    cat "$tmp/response" >&2
    return 1
  }
  demo_pass "$method $url ($status)"
}
new_reservation() {
  jq -n --arg event "$EVENT_ID" --arg type "$TICKET_TYPE_ID" '{eventId:$event,items:[{ticketTypeId:$type,quantity:1}]}' > "$tmp/body"
  call attendee POST "$ticketing/reservations" 201 "$tmp/body"
  reservation=$(jq -er '.reservationId | select(type == "string" and test("^[a-fA-F0-9-]{36}$"))' "$tmp/response")
  echo "Reservation: $reservation"
}
# Authentication checks send no state-changing requests.
call none GET "$ticketing/tickets/me" 401
call none GET "$billing/invoices/me" 401
call attendee GET "$ticketing/ticketing/events/$EVENT_ID/availability" 200
call attendee GET "$ticketing/tickets/me" 200
call attendee GET "$billing/invoices/me" 200
new_reservation
if [[ -n ${OTHER_TOKEN:-} || -n ${OTHER_TOKEN_FILE:-} ]]; then
  write_auth_config OTHER_TOKEN OTHER_TOKEN_FILE "$tmp/other" || exit 2
  call other GET "$ticketing/reservations/$reservation" 403
else demo_skip 'reservation ownership (set OTHER_TOKEN or OTHER_TOKEN_FILE)'; fi
call attendee DELETE "$ticketing/reservations/$reservation" 204
call attendee GET "$ticketing/reservations/$reservation" 200
jq -e '.status == "CANCELLED"' "$tmp/response" > /dev/null || {
  demo_fail 'reservation not cancelled' >&2
  exit 1
}
new_reservation
jq -n --arg id "$reservation" '{reservationId:$id,paymentToken:"tok_decline_e2e",billingDetails:{name:"E2E test",address:"Test address"}}' > "$tmp/body"
key=$(cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen)
# Billing consumes reservations asynchronously; retry only the documented unknown-reservation response.
for ((i = 1; i <= 30; i++)); do
  status=$(curl --config "$tmp/attendee" -sS --connect-timeout 5 --max-time 20 -H 'Content-Type: application/json' -H "Idempotency-Key: $key" --data-binary "@$tmp/body" -o "$tmp/response" -w '%{http_code}' "$billing/payments")
  [[ $status == 422 ]] && jq -e '.type == "/problems/unknown-reservation"' "$tmp/response" > /dev/null 2>&1 || break
  ((i == 30)) || sleep 2
done
[[ $status == 402 ]] || {
  demo_fail "declined payment HTTP $status; expected 402" >&2
  cat "$tmp/response" >&2
  exit 1
}
demo_pass 'declined payment (402)'
call attendee DELETE "$ticketing/reservations/$reservation" 204
if [[ -n ${PROMOTER_TOKEN:-} || -n ${PROMOTER_TOKEN_FILE:-} ]]; then
  write_auth_config PROMOTER_TOKEN PROMOTER_TOKEN_FILE "$tmp/promoter" || exit 2
  call promoter GET "$ticketing/ticketing/events/$EVENT_ID/sales" 200
  call promoter GET "$billing/venue-charges" 200
else demo_skip 'promoter sales and venue charges (set PROMOTER_TOKEN or PROMOTER_TOKEN_FILE)'; fi
if [[ -n ${VENUE_CHARGE_ID:-} ]]; then
  [[ -n ${PROMOTER_TOKEN:-} || -n ${PROMOTER_TOKEN_FILE:-} ]] || {
    echo "VENUE_CHARGE_ID requires a promoter token" >&2
    exit 2
  }
  : "${PAYMENT_TOKEN:?VENUE_CHARGE_ID requires a fake PAYMENT_TOKEN}"
  [[ $VENUE_CHARGE_ID =~ ^[a-fA-F0-9-]{36}$ ]] || {
    echo 'Invalid venue charge ID' >&2
    exit 2
  }
  jq -n --arg token "$PAYMENT_TOKEN" '{paymentToken:$token,billingDetails:{name:"E2E test",address:"Test address"}}' > "$tmp/body"
  key=$(cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen)
  call promoter POST "$billing/venue-charges/$VENUE_CHARGE_ID/payments" 201 "$tmp/body" "$key"
  jq -e --arg charge "$VENUE_CHARGE_ID" '.chargeId == $charge and .purpose == "VENUE_RENTAL" and .status == "CAPTURED" and (.invoiceId | type == "string")' "$tmp/response" > /dev/null || {
    demo_fail 'venue charge payment response' >&2
    exit 1
  }
else demo_skip 'venue charge payment (set VENUE_CHARGE_ID and promoter token)'; fi
echo 'Scenario checks passed; inspect SKIP lines for missing coverage.'
