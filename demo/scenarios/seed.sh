#!/usr/bin/env bash
# Data to show before the demo: an event on sale and one with a single ticket.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
on_sale "Seed concert $RANDOM" '[{"name":"General","price":"25.00","quantity":80},{"name":"VIP","price":"60.00","quantity":20}]'
CONCERT=$EVENT_ID
reserve 2
pay
wait_tickets
step 'A second event, with one ticket'
create_event "Seed last ticket $RANDOM"
book_venue
publish_event
set_ticket_types '[{"name":"Last one","price":"25.00","quantity":1}]'
step 'Ready'
say "on sale, with 2 tickets sold: $CONCERT"
say "one ticket only:              $EVENT_ID"
