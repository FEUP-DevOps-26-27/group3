#!/usr/bin/env bash
# A declined card, a repeated request and a reservation that is gone.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
on_sale "Payment demo $RANDOM" '[{"name":"General","price":"25.00","quantity":10}]'

step 'The card is declined: 402, and the reservation stays held'
reserve 1
try_pay tok_decline_demo "$(new_uuid)"
[[ $STATUS == 402 ]] || die "declined card: HTTP $STATUS, expected 402"
demo_pass "POST /payments with a declined card -> 402 ($(body .type))"
call 200 client GET "/reservations/$RESERVATION_ID"
check 'the reservation is still HELD' '.status == "HELD"'

step 'Another card works, and sending the same request twice charges once'
KEY=$(new_uuid)
try_pay tok_ok "$KEY"
[[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
PAYMENT_ID=$(body .paymentId)
demo_pass "first request -> 202, payment $PAYMENT_ID"
try_pay tok_ok "$KEY"
[[ $STATUS == 202 ]] || die "repeated payment: HTTP $STATUS, expected 202"
check 'second request with the same Idempotency-Key -> the same payment' ".paymentId == \"$PAYMENT_ID\""
wait_tickets
try_pay tok_ok "$(new_uuid)"
[[ $STATUS == 409 ]] || die "second payment: HTTP $STATUS, expected 409"
demo_pass "a new payment for the same reservation -> 409 ($(body .type))"

step 'Paying a cancelled reservation: 409'
reserve 1
try_pay tok_decline_demo "$(new_uuid)"
[[ $STATUS == 402 ]] || die "declined card: HTTP $STATUS, expected 402"
say 'Billing knows the reservation (a declined card got 402)'
call 204 client DELETE "/reservations/$RESERVATION_ID"
for ((i = 0; i < 20; i++)); do
  try_pay tok_decline_demo "$(new_uuid)"
  [[ $STATUS == 402 ]] || break
  sleep 1
done
[[ $STATUS == 409 ]] || die "payment of a cancelled reservation: HTTP $STATUS, expected 409"
demo_pass "POST /payments -> 409 ($(body .type))"
passed 'nobody was charged twice or for nothing'
