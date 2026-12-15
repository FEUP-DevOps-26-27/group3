#!/usr/bin/env bash
# Who may call what: no token, wrong role, someone else's data, then allowed.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
TYPES='[{"name":"General","price":"25.00","quantity":10}]'
on_sale "Access demo $RANDOM" "$TYPES"

step 'Roles in each token'
for who in client promoter; do say "$who: $(claims "$who" | jq -c '{sub, roles, iss}')"; done

step 'Without a token: 401'
call 401 - GET /tickets/me
call 401 - GET /invoices/me

step 'A client without the promoter role: 403'
if claims client | jq -e '.roles | tostring | contains("promoter")' > /dev/null; then
  demo_skip 'the client account also has the promoter role; set a CLIENT_ account without it'
else
  call 403 client PUT "/ticketing/events/$EVENT_ID/ticket-types" "{\"ticketTypes\":$TYPES}"
  call 403 client GET "/ticketing/events/$EVENT_ID/sales"
  call 403 client GET /venue-charges
fi

step "Someone else's reservation: 403"
reserve 1
if [[ $(claims client | jq -r .sub) == "$(claims promoter | jq -r .sub)" ]]; then
  demo_skip 'the client and the promoter are the same account'
else
  call 403 promoter GET "/reservations/$RESERVATION_ID"
fi

step 'The right user: allowed'
call 200 client GET "/reservations/$RESERVATION_ID"
call 200 promoter GET "/ticketing/events/$EVENT_ID/sales"
call 200 promoter GET /venue-charges
call 204 client DELETE "/reservations/$RESERVATION_ID"
passed '401, 403 and the allowed calls'
