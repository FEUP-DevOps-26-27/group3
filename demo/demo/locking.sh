#!/usr/bin/env bash
set -uo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/../lib/output.sh"

if [[ ! -t 0 ]]; then
  echo 'This interactive demo requires a terminal.' >&2
  exit 2
fi
printf 'Race two reservations for a test ticket type with exactly one ticket available.\n'
source "$(dirname -- "${BASH_SOURCE[0]}")/../lib/interactive.sh"
ensure_event || exit 1
ensure_attendee || exit 1
source "$(dirname -- "${BASH_SOURCE[0]}")/../lib/auth.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/../lib/select-ticket.sh"
select_ticket_type "$EVENT_ID" locking || exit 1
[[ $EVENT_ID =~ ^[a-zA-Z0-9_-]+$ && $TICKET_TYPE_ID =~ ^[a-fA-F0-9-]{36}$ ]] || {
  echo 'Invalid event or ticket type ID.' >&2
  exit 2
}
ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
ticketing=${ticketing%/}
umask 077
tmp=$(mktemp -d) || exit 1
write_auth_config ATTENDEE_TOKEN TOKEN_FILE "$tmp/auth" || {
  rm -rf -- "$tmp"
  exit 1
}
cleanup() {
  local n id status
  for n in 1 2; do
    [[ -s $tmp/response$n ]] || continue
    id=$(jq -er '.reservationId | select(type == "string" and test("^[a-fA-F0-9-]{36}$"))' "$tmp/response$n" 2> /dev/null) || continue
    status=$(curl --config "$tmp/auth" -sS --connect-timeout 5 --max-time 15 -X DELETE -o /dev/null -w '%{http_code}' "$ticketing/reservations/$id") || status=000
    if [[ $status == 204 ]]; then echo "Cancelled reservation $id."; else
      echo "WARNING: could not cancel reservation $id (HTTP $status); cancel it manually." >&2
      cleanup_failed=1
    fi
  done
}
trap 'rm -rf -- "$tmp"' EXIT
available() {
  local status
  status=$(curl --config "$tmp/auth" -sS --connect-timeout 5 --max-time 15 -o "$tmp/availability" -w '%{http_code}' "$ticketing/ticketing/events/$EVENT_ID/availability") || return 1
  [[ $status == 200 ]] || {
    echo "Availability request failed: HTTP $status" >&2
    return 1
  }
  jq -er --arg event "$EVENT_ID" --arg type "$TICKET_TYPE_ID" 'select(.eventId == $event and .salesStatus == "OPEN") | [.ticketTypes[] | select(.ticketTypeId == $type) | .available] | if length == 1 then .[0] else error("ticket type missing or duplicated") end' "$tmp/availability"
}
initial=$(available) || {
  echo 'Could not read ticket availability.' >&2
  exit 1
}
echo "Available before race: $initial"
[[ $initial == 1 ]] || {
  echo 'Use a dedicated ticket type with exactly one available ticket.' >&2
  exit 1
}
read -r -p 'Create two competing reservations in this test environment? Type yes: ' answer || exit 1
[[ $answer == yes ]] || {
  echo 'Demo cancelled.'
  exit 0
}
jq -n --arg event "$EVENT_ID" --arg type "$TICKET_TYPE_ID" '{eventId:$event,items:[{ticketTypeId:$type,quantity:1}]}' > "$tmp/body"
request() {
  local n=$1
  curl --config "$tmp/auth" -sS --connect-timeout 5 --max-time 20 -H 'Content-Type: application/json' --data-binary "@$tmp/body" -o "$tmp/response$n" -w '%{http_code}' "$ticketing/reservations" > "$tmp/status$n" || printf '000' > "$tmp/status$n"
}
request 1 &
p1=$!
request 2 &
p2=$!
wait "$p1" || true
wait "$p2" || true
status1=$(cat "$tmp/status1")
status2=$(cat "$tmp/status2")
echo "Reservation request 1: HTTP $status1"
echo "Reservation request 2: HTTP $status2"
result=0
cleanup_failed=0
if [[ ($status1 == 201 && $status2 == 409) || ($status1 == 409 && $status2 == 201) ]]; then
  demo_pass 'exactly one reservation succeeded; the other was rejected.'
else
  demo_fail 'expected one HTTP 201 and one HTTP 409.' >&2
  result=1
fi
after=$(available) || after=unknown
echo "Available while held: $after"
[[ $after == 0 ]] || {
  demo_fail 'expected zero available while held.' >&2
  result=1
}
cleanup
[[ $cleanup_failed == 0 ]] || result=1
final=$(available) || final=unknown
echo "Available after cancellation: $final"
[[ $final == 1 ]] || {
  demo_fail 'expected availability to return to one (other activity may affect it).' >&2
  result=1
}
exit "$result"
