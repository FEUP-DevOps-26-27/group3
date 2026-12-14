#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/output.sh"
: "${EVENT_ID:?Set EVENT_ID to a published test event}"
: "${TICKET_TYPE_ID:?Set TICKET_TYPE_ID to an available ticket type}"
: "${PAYMENT_TOKEN:?Set PAYMENT_TOKEN to a test-provider token}"
: "${E2E_TEST_DATA:?Set E2E_TEST_DATA=yes after confirming this is a test event and payment provider}"
[[ $E2E_TEST_DATA == yes ]] || {
  echo 'E2E_TEST_DATA must be yes' >&2
  exit 2
}
[[ $EVENT_ID =~ ^[a-zA-Z0-9_-]+$ && $TICKET_TYPE_ID =~ ^[a-fA-F0-9-]{36}$ ]] || {
  echo 'Invalid event or ticket type ID' >&2
  exit 2
}
[[ ${POLL_ATTEMPTS:-30} =~ ^[1-9][0-9]*$ && ${POLL_SECONDS:-2} =~ ^[0-9]+$ ]] || {
  echo 'Invalid polling settings' >&2
  exit 2
}
ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
billing=${BILLING_URL:-https://billing.13-53-98-231.sslip.io}
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/auth.sh"
write_auth_config ATTENDEE_TOKEN TOKEN_FILE "$tmp/auth" || exit 2
request() {
  local method=$1 url=$2 expected=$3 body=${4:-} key=${5:-} status
  local -a opts=(--config "$tmp/auth" --silent --show-error --connect-timeout 5 --max-time 20 -X "$method" -o "$tmp/response" -w '%{http_code}')
  [[ -z $body ]] || opts+=(-H 'Content-Type: application/json' --data-binary "@$body")
  [[ -z $key ]] || opts+=(-H "Idempotency-Key: $key")
  status=$(curl "${opts[@]}" "$url") || {
    demo_fail "$method $url (connection error)" >&2
    return 1
  }
  [[ $status == "$expected" ]] || {
    demo_fail "$method $url (HTTP $status; expected $expected)" >&2
    cat "$tmp/response" >&2
    return 1
  }
  demo_pass "$method $url ($status)"
}
valid_id() { jq -er --arg k "$1" '.[$k] | select(type == "string" and test("^[a-fA-F0-9-]{36}$"))' "$tmp/response"; }
poll() {
  local url=$1 condition=$2 label=$3
  for ((i = 1; i <= ${POLL_ATTEMPTS:-30}; i++)); do
    request GET "$url" 200
    if jq -e "$condition" "$tmp/response" > /dev/null; then
      demo_pass "$label"
      return 0
    fi
    ((i == ${POLL_ATTEMPTS:-30})) || sleep "${POLL_SECONDS:-2}"
  done
  demo_fail "$label (timed out)" >&2
  return 1
}
# Check availability and create a one-ticket hold.
request GET "${ticketing%/}/ticketing/events/$EVENT_ID/availability" 200
jq -e --arg event "$EVENT_ID" --arg type "$TICKET_TYPE_ID" '.eventId == $event and .salesStatus == "OPEN" and any(.ticketTypes[]; .ticketTypeId == $type and .available >= 1)' "$tmp/response" > /dev/null || {
  demo_fail 'event or ticket type unavailable' >&2
  exit 1
}
jq -n --arg event "$EVENT_ID" --arg type "$TICKET_TYPE_ID" '{eventId:$event,items:[{ticketTypeId:$type,quantity:1}]}' > "$tmp/body"
request POST "${ticketing%/}/reservations" 201 "$tmp/body"
reservation=$(valid_id reservationId)
echo "Reservation: $reservation (retained; no automatic cleanup)"
jq -e '.status == "HELD"' "$tmp/response" > /dev/null
jq -n --arg id "$reservation" --arg token "$PAYMENT_TOKEN" '{reservationId:$id,paymentToken:$token,billingDetails:{name:"E2E test",address:"Test address"}}' > "$tmp/body"
key=$(cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen)
# Billing receives reservation copies asynchronously. Retry only the explicit
# unknown-reservation response; never retry an uncertain network outcome.
for ((i = 1; i <= ${POLL_ATTEMPTS:-30}; i++)); do
  status=$(curl --config "$tmp/auth" -sS --connect-timeout 5 --max-time 20 -H 'Content-Type: application/json' -H "Idempotency-Key: $key" --data-binary "@$tmp/body" -o "$tmp/response" -w '%{http_code}' "${billing%/}/payments") || {
    demo_fail 'payment request failed; outcome may be unknown' >&2
    exit 1
  }
  [[ $status == 202 ]] && break
  if [[ $status != 422 ]] || ! jq -e '.type == "/problems/unknown-reservation"' "$tmp/response" > /dev/null 2>&1 || ((i == ${POLL_ATTEMPTS:-30})); then
    demo_fail "payment request returned HTTP $status" >&2
    cat "$tmp/response" >&2
    exit 1
  fi
  echo 'Waiting for Billing to receive the reservation...'
  sleep "${POLL_SECONDS:-2}"
done
demo_pass 'payment authorized (202)'
payment=$(valid_id paymentId)
echo "Payment: $payment"
request POST "${billing%/}/payments" 202 "$tmp/body" "$key"
jq -e --arg id "$payment" '.paymentId == $id' "$tmp/response" > /dev/null || {
  demo_fail 'payment idempotency' >&2
  exit 1
}
demo_pass 'payment idempotency'
# Ticketing confirms the reservation asynchronously after Billing authorizes payment.
poll "${ticketing%/}/reservations/$reservation" '.status == "CONFIRMED" and (.ticketIds | length) == 1' 'reservation confirmed and ticket issued'
ticket=$(jq -er '.ticketIds[0] | select(type == "string" and test("^[a-fA-F0-9-]{36}$"))' "$tmp/response")
echo "Ticket: $ticket"
request GET "${ticketing%/}/tickets/$ticket" 200
jq -e --arg id "$ticket" --arg r "$reservation" '.ticketId == $id and .reservationId == $r and .status == "VALID"' "$tmp/response" > /dev/null
poll "${billing%/}/payments/$payment" '.status == "CAPTURED" and (.invoiceId | type == "string")' 'payment captured and invoice issued'
invoice=$(valid_id invoiceId)
echo "Invoice: $invoice"
request GET "${billing%/}/invoices/$invoice" 200
request GET "${ticketing%/}/tickets/me" 200
request GET "${billing%/}/invoices/me" 200
# Return the ticket and wait until Billing records the refund.
request POST "${ticketing%/}/tickets/$ticket/return" 202
jq -e --arg id "$ticket" '.ticketId == $id and .status == "RETURNED"' "$tmp/response" > /dev/null
poll "${billing%/}/payments/$payment" '(.amountRefunded | tonumber) > 0' 'refund recorded'
demo_pass "purchase and return flow (reservation $reservation, payment $payment, invoice $invoice, ticket $ticket)"
