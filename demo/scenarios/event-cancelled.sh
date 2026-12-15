#!/usr/bin/env bash
# Group 2 cancels a sold event: every ticket is cancelled and refunded.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
on_sale "Cancelled event demo $RANDOM" '[{"name":"General","price":"25.00","quantity":10}]'

step 'The client buys two tickets'
reserve 2
pay
wait_tickets

step 'The promoter cancels the event: Events (Group 2) publishes EventCancelled'
call 204 promoter POST "/events/$EVENT_ID/cancel" '{"reason":"Demo: the artist is ill"}'

step 'Ticketing cancels the tickets and Billing refunds them, with no further request'
wait_for 'the ticket is CANCELLED' client "/tickets/$TICKET_ID" '.status == "CANCELLED"'
wait_for 'both tickets were refunded' client "/payments/$PAYMENT_ID" '.amountRefunded == "50.00"'
call 409 client POST /reservations "$(reserve_json 1)"
say "no more sales: $(body .type)"
passed 'a cancelled event refunds everyone'
