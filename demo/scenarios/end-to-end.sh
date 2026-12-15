#!/usr/bin/env bash
# From a promoter's idea to a refunded ticket, across all five groups.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

step '1. Sign in: Users service (Group 4)'
sign_in promoter promoter
sign_in client client
[[ $DEMO_TARGET == aws && -z ${VENUE_MANAGER_TOKEN:-}${VENUE_MANAGER_EMAIL:-} ]] || sign_in venue_manager venue-manager
confirm_aws

step '2. The promoter creates an event: Events (Group 2)'
register_promoter
create_event "Demo concert $RANDOM"

step '3. The promoter books a venue: Events calls Places (Group 5)'
book_venue

step '4. BookingConfirmed reaches Billing, which charges the venue to the promoter'
wait_for 'the venue charge exists' promoter "/venue-charges?eventId=$EVENT_ID" '.items | length > 0'
CHARGE_ID=$(body '.items[0].chargeId')
say "charge $CHARGE_ID, $(body '.items[0].amountDue') EUR, $(body '.items[0].status')"
OPTS=(-H "Idempotency-Key: $(new_uuid)")
call 201 promoter POST "/venue-charges/$CHARGE_ID/payments" '{"paymentToken":"tok_ok","billingDetails":{"name":"Demo Promoter","address":"Rua da Demo 2, Porto"}}'
OPTS=()
wait_for 'the venue charge is paid' promoter "/venue-charges?eventId=$EVENT_ID" '.items[0].status == "PAID"'

step '5. The promoter publishes it: EventPublished reaches Ticketing, which opens the sales'
publish_event
set_ticket_types '[{"name":"General","price":"25.00","quantity":80},{"name":"VIP","price":"60.00","quantity":20}]'

step '6. The client reserves two tickets: Ticketing'
call 200 client GET "/ticketing/events/$EVENT_ID/availability"
say "$(body '[.ticketTypes[] | "\(.name): \(.available) left at \(.price) EUR"] | join(", ")')"
reserve 2

step '7. The client pays: Billing, then Ticketing, then Billing again, through the broker'
pay
wait_tickets

step '8. The client sees the ticket, with the venue read from Places, and the invoice'
call 200 client GET "/tickets/$TICKET_ID"
say "$(body '"\(.event.title), \(.event.startDateTime), \(.venue.name // "no venue"), \(.venue.address // "no address")"')"
check 'the ticket shows the venue' '.venue.name != null and .venue.address != null'
call 200 client GET "/invoices/$INVOICE_ID"
say "invoice $(body .number), $(body .total) EUR"

step '9. The client returns one ticket: Billing refunds it'
call 202 client POST "/tickets/$TICKET_ID/return"
wait_for 'exactly one ticket was refunded' client "/payments/$PAYMENT_ID" '.amountRefunded == "25.00"'
wait_for 'the credit note was issued' client '/invoices/me?type=credit-note' "any(.items[]; .relatesTo == \"$INVOICE_ID\")"

step '10. The promoter sees the sales'
call 200 promoter GET "/ticketing/events/$EVENT_ID/sales"
check 'General: 2 sold, 1 returned, 79 available' '.ticketTypes[] | select(.name == "General") | .sold == 2 and .returned == 1 and .available == 79'

step '11. The client tries to review the event: Reviews (Group 1)'
call 422 client POST /reviews "$(jq -n --arg e "$EVENT_ID" '{eventId:$e,target:"EVENT",rating:5}')"
say "refused until the event ends: $(body '.detail // .title')"

passed 'one purchase crossed the five groups'
