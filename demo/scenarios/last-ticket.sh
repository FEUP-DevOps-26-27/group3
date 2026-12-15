#!/usr/bin/env bash
# Two requests for the last ticket at the same moment: only one gets it.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
on_sale "Last ticket demo $RANDOM" '[{"name":"Last one","price":"25.00","quantity":1}]'

step 'Two reservations at once for one ticket'
reserve_json 1 > "$TMP/json"
for n in 1 2; do
  curl -sS --max-time 20 --config "$TMP/client.auth" -H 'Content-Type: application/json' --data-binary "@$TMP/json" \
    -o "$TMP/race$n" -w '%{http_code}' "$GATEWAY/reservations" > "$TMP/code$n" &
done
wait
say "request 1: $(cat "$TMP/code1"), request 2: $(cat "$TMP/code2")"
[[ $(cat "$TMP/code1")/$(cat "$TMP/code2") =~ ^(201/409|409/201)$ ]] || die 'expected one 201 and one 409'
demo_pass 'one 201 and one 409'
call 200 client GET "/ticketing/events/$EVENT_ID/availability"
check 'nothing left, and nothing oversold' '.ticketTypes[0].available == 0'

step 'The winner cancels, so the ticket is back on sale'
for n in 1 2; do [[ $(cat "$TMP/code$n") != 201 ]] || RESERVATION_ID=$(jq -r .reservationId "$TMP/race$n"); done
call 204 client DELETE "/reservations/$RESERVATION_ID"
call 200 client GET "/ticketing/events/$EVENT_ID/availability"
check 'one ticket available again' '.ticketTypes[0].available == 1'

step 'Asking for more than there are: 409'
call 409 client POST /reservations "$(reserve_json 5)"
say "$(body '"\(.type): \(.detail)"')"
passed 'the last ticket was sold once'
