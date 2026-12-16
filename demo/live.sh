#!/usr/bin/env bash
# The live demo of Ticketing and Billing: the normal purchase, then what happens
# when things go wrong. Each step pauses so the presenter can talk.
# One account with the client, promoter and venue-manager roles is enough:
# DEMO_TOKEN, or DEMO_EMAIL and DEMO_PASSWORD, or the prompt. A second account
# (OTHER_TOKEN, or OTHER_EMAIL and OTHER_PASSWORD) adds the 403 check.
# DEMO_EVENT (a title or an id) chooses the event at the start.
# DEMO_TARGET=local runs it on Group 4's stack, where the outages also run.
DEMO_TARGET=${DEMO_TARGET:-aws}
source "$(dirname -- "${BASH_SOURCE[0]}")/scenarios/lib.sh"
[[ -t 0 && -t 1 ]] || {
  echo 'live.sh needs a terminal.' >&2
  exit 2
}
export DEMO_TARGET DEMO_PAUSE=yes

STATE_VARS='EVENT_ID EVENT_TITLE TICKET_TYPE_ID RESERVATION_ID PAYMENT_ID TICKET_ID INVOICE_ID'
for var in $STATE_VARS; do printf -v "$var" '%s' ''; done
STATE=$TMP/state

# The locals have odd names because printf -v would set a local of the same name.
ask() { # ask <var> <prompt> [default]
  local _ask
  read -r -p "     $2${3:+ [$3]}: " _ask < /dev/tty || exit 130
  printf -v "$1" '%s' "${_ask:-${3:-}}"
}
pick() { # pick <var> <count> <prompt>: a number from 1 to <count>
  local _pick
  while :; do
    ask _pick "$3" 1
    [[ $_pick =~ ^[0-9]{1,4}$ ]] && ((10#$_pick >= 1 && 10#$_pick <= $2)) && break
    say "Enter a number from 1 to $2."
  done
  printf -v "$1" '%s' "$((10#$_pick))"
}
need() { # need <var> <what to run first>
  [[ -n ${!1} ]] || {
    demo_skip "first $2"
    exit 1
  }
}
forget_purchase() { RESERVATION_ID='' PAYMENT_ID='' TICKET_ID='' INVOICE_ID=''; }

save_state() {
  local var
  for var in $STATE_VARS; do printf '%s=%q\n' "$var" "${!var:-}"; done > "$STATE"
}
# run [-n] <command>: in a subshell, so that a failed check or q returns to the
# menu. -n keeps the chosen event and purchase, for commands with their own.
run() {
  local code save=yes
  [[ $1 != -n ]] || {
    save=''
    shift
  }
  trap ':' INT
  (
    trap - INT
    [[ -z $save ]] || trap save_state EXIT
    "$@"
  )
  code=$?
  trap 'exit 130' INT
  [[ ! -f $STATE ]] || source "$STATE"
  case $code in
    0) ;;
    130) demo_skip 'stopped' ;;
    *) demo_fail 'that did not finish; the menu is still here' ;;
  esac
}

# ---- Signing in ----
SHARED=''
accounts() {
  local prefix
  if [[ $DEMO_TARGET == aws && -z ${DEMO_TOKEN:-}${DEMO_EMAIL:-}${CLIENT_TOKEN:-}${CLIENT_EMAIL:-} ]]; then
    read -r -s -p 'Token of the demo account (input hidden, Enter to use email and password): ' DEMO_TOKEN < /dev/tty || exit 1
    echo
    if [[ -z $DEMO_TOKEN ]]; then
      read -r -p 'Email: ' DEMO_EMAIL < /dev/tty || exit 1
      read -r -s -p 'Password (input hidden): ' DEMO_PASSWORD < /dev/tty || exit 1
      echo
    fi
  fi
  for prefix in CLIENT PROMOTER VENUE_MANAGER; do
    local token=${prefix}_TOKEN email=${prefix}_EMAIL password=${prefix}_PASSWORD
    [[ -z ${!token:-}${!email:-} ]] || continue
    if [[ -n ${DEMO_TOKEN:-} ]]; then
      printf -v "$token" '%s' "$DEMO_TOKEN"
      export "${token?}"
    elif [[ -n ${DEMO_EMAIL:-} ]]; then
      printf -v "$email" '%s' "$DEMO_EMAIL"
      printf -v "$password" '%s' "${DEMO_PASSWORD:-}"
      export "${email?}" "${password?}"
    fi
    SHARED="$SHARED $prefix"
  done
}
forget_accounts() {
  local prefix
  for prefix in $SHARED; do unset "${prefix}_TOKEN" "${prefix}_EMAIL" "${prefix}_PASSWORD"; done
  unset DEMO_TOKEN DEMO_EMAIL DEMO_PASSWORD
  SHARED=''
  rm -f -- "$TMP"/*.auth
}
sign_in_all() {
  step 'Signing in'
  sign_in client client
  sign_in promoter promoter
  if [[ $DEMO_TARGET == local ]] || claims client | jq -e '.roles | tostring | contains("venue-manager")' > /dev/null; then
    sign_in venue_manager venue-manager
  fi
  [[ $DEMO_TARGET == local || -n ${OTHER_TOKEN:-}${OTHER_EMAIL:-} ]] && sign_in other client
  say "token valid until $(claims client | jq -r '.exp | localtime | strftime("%H:%M")')"
}

# ---- Menu actions ----
# ---- The normal flow ----
choose_event() {
  local page=1 n wanted list=$TMP/onsale id
  step 'Events on sale, with what Ticketing has left of each'
  : > "$TMP/events"
  while :; do
    request - GET "/events?page=$page&limit=50"
    [[ $STATUS == 200 ]] || die "GET /events: HTTP $STATUS"
    body -c '.items[] | {eventId, title}' >> "$TMP/events"
    (($(body '.items | length') == 50)) || break
    ((page++))
  done
  : > "$list"
  while read -r id; do
    request client GET "/ticketing/events/$id/availability"
    [[ $STATUS == 200 ]] && body -c 'select(.salesStatus == "OPEN") | {eventId, title, startDateTime, left: ([.ticketTypes[].available] | add // 0)}' >> "$list"
  done < <(jq -r .eventId "$TMP/events")
  n=$(jq -s length "$list")
  ((n > 0)) || die 'no event is on sale'
  jq -rs 'to_entries[] | "     \(.key + 1)) \(.value.title), \(.value.startDateTime[:10]), \(.value.left) left"' "$list"
  wanted=${1:-}
  [[ -n $wanted ]] || ask wanted 'Number, part of the title or event id' "${DEMO_EVENT:-1}"
  if [[ $wanted =~ ^[0-9]{1,4}$ ]] && ((10#$wanted >= 1 && 10#$wanted <= n)); then
    id=$(jq -rs --argjson i "$((10#$wanted - 1))" '.[$i].eventId' "$list")
  else
    id=$(jq -rs --arg w "$wanted" '[.[] | select(.eventId == $w or (.title | ascii_downcase | contains($w | ascii_downcase)))] | if length == 1 then .[0].eventId else empty end' "$list")
    : > "$BODY"
    [[ -n $id ]] || die "no single event on sale matches \"$wanted\""
  fi
  EVENT_ID=$id
  EVENT_TITLE=$(jq -rs --arg e "$id" '.[] | select(.eventId == $e) | .title' "$list")
  TICKET_TYPE_ID=''
  forget_purchase
  demo_pass "event: $EVENT_TITLE ($EVENT_ID)"
}

availability() {
  need EVENT_ID 'choose an event'
  step "What is left for $EVENT_TITLE: Ticketing"
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  body -r '"     sales \(.salesStatus), starts \(.startDateTime)", (.ticketTypes[] | "     \(.name): \(.available) left at \(.price) EUR")'
}

reserve_tickets() { # reserve_tickets [quantity]: without it, asks for the type and quantity
  local n i=1 quantity=${1:-}
  need EVENT_ID 'choose an event'
  request client GET "/ticketing/events/$EVENT_ID/availability"
  [[ $STATUS == 200 ]] || die "availability: HTTP $STATUS"
  n=$(body '.ticketTypes | length')
  ((n > 0)) || die 'this event has no ticket types'
  if [[ -z $quantity ]]; then
    body -r '.ticketTypes | to_entries[] | "     \(.key + 1)) \(.value.name): \(.value.available) left at \(.value.price) EUR"'
    pick i "$n" 'Ticket type'
    while :; do
      ask quantity 'How many' 2
      [[ $quantity =~ ^[1-9][0-9]?$ ]] && break
    done
  fi
  TICKET_TYPE_ID=$(body -r --argjson i "$((i - 1))" '.ticketTypes[$i].ticketTypeId')
  step "The client reserves $quantity $(body -r --argjson i "$((i - 1))" '.ticketTypes[$i].name'): Ticketing holds them while the client pays"
  forget_purchase
  reserve "$quantity"
}

pay_reservation() {
  local key
  need RESERVATION_ID 'reserve tickets'
  step 'The client pays: Billing authorises the card'
  key=$(new_uuid)
  try_pay tok_ok "$key"
  [[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
  PAYMENT_ID=$(body .paymentId)
  demo_pass "POST /payments -> 202"
  say "payment $PAYMENT_ID, $(body .amount) EUR, $(body .status)"
  step 'Through the broker: Ticketing issues the tickets, then Billing captures the payment and invoices'
  wait_tickets
  say "first ticket $TICKET_ID, invoice $INVOICE_ID"
}

pick_ticket() { # sets TICKET_ID to one of the client's valid tickets, unless one is chosen
  local n i
  [[ -z $TICKET_ID ]] || return 0
  call 200 client GET "/tickets/me?status=VALID${EVENT_ID:+&eventId=$EVENT_ID}&pageSize=20"
  n=$(body '.items | length')
  ((n > 0)) || die 'no valid ticket; buy one first'
  body -r '.items | to_entries[] | "     \(.key + 1)) \(.value.event.title), \(.value.ticketType.name), \(.value.price) EUR"'
  pick i "$n" 'Ticket'
  TICKET_ID=$(body -r --argjson i "$((i - 1))" '.items[$i].ticketId')
}

show_ticket() {
  local payment=$PAYMENT_ID invoice=$INVOICE_ID
  pick_ticket
  step 'The ticket: Ticketing, with the venue of the event'
  call 200 client GET "/tickets/$TICKET_ID"
  [[ $(body .reservationId) == "$RESERVATION_ID" ]] || payment='' invoice=''
  body -r '"     \(.event.title), \(.event.startDateTime)",
    "     \(.venue.name // "no venue"), \(.venue.address // "no address") \(.venue.city // "")",
    "     \(.ticketType.name), \(.price) \(.currency), \(.status)"'
  body -e '.venue.name != null' > /dev/null || demo_skip 'no venue: events published before the Places fix show none'
  if [[ -z $invoice && -n $payment ]]; then
    request client GET "/payments/$payment"
    invoice=$(body '.invoiceId // empty')
  fi
  [[ -n $invoice ]] || return 0
  step 'The invoice: Billing'
  call 200 client GET "/invoices/$invoice"
  body -r '"     \(.type) \(.number), \(.total) \(.currency), issued \(.issuedAt)", "     to \(.billingDetails.name), \(.billingDetails.address // "")"'
}

return_ticket() {
  local price refunded=0 notes=0 payment=$PAYMENT_ID invoice=$INVOICE_ID
  pick_ticket
  request client GET "/tickets/$TICKET_ID"
  [[ $STATUS == 200 ]] || die "ticket: HTTP $STATUS"
  price=$(body .price)
  [[ $(body .reservationId) == "$RESERVATION_ID" ]] || payment='' invoice=''
  if [[ -n $payment ]]; then
    request client GET "/payments/$payment"
    refunded=$(body '.amountRefunded // "0"')
  fi
  if [[ -n $invoice ]]; then
    request client GET '/invoices/me?type=credit-note&pageSize=100'
    notes=$(body --arg i "$invoice" '[.items[]? | select(.relatesTo == $i)] | length')
  fi
  step "The client returns a ticket ($price EUR): Ticketing frees it, Billing refunds it"
  call 202 client POST "/tickets/$TICKET_ID/return"
  wait_for 'the ticket is RETURNED' client "/tickets/$TICKET_ID" '.status == "RETURNED"'
  if [[ -n $payment ]]; then
    wait_for 'Billing refunded it' client "/payments/$payment" "(.amountRefunded | tonumber) > $refunded"
    say "refunded on this payment: $(body .amountRefunded) EUR"
  fi
  if [[ -n $invoice ]]; then
    wait_for 'the credit note was issued' client '/invoices/me?type=credit-note&pageSize=100' "[.items[] | select(.relatesTo == \"$invoice\")] | length > $notes"
    body -r --arg i "$invoice" '[.items[] | select(.relatesTo == $i)] | max_by(.issuedAt) | "     credit note \(.number), \(.total) \(.currency)"'
  fi
  TICKET_ID=''
}

promoter_view() {
  need EVENT_ID 'choose an event'
  step "The promoter's sales for $EVENT_TITLE: Ticketing"
  call 200 promoter GET "/ticketing/events/$EVENT_ID/sales"
  body -r '"     sales \(.salesStatus), \(.taken) of \(.maxTickets) taken",
    (.ticketTypes[] | "     \(.name): \(.sold) sold, \(.returned) returned, \(.held) held, \(.available) available")'
  step "What the promoter owes for the venue: Billing"
  call 200 promoter GET "/venue-charges?eventId=$EVENT_ID"
  (($(body '.items | length') > 0)) || say 'no venue charges for this event'
  body -r '.items[:5][] | "     \(.amount) EUR, due \(.amountDue) EUR, \(.status), last day \(.lastDay)"'
}

purchase() {
  need EVENT_ID 'choose an event'
  availability
  reserve_tickets 2
  pay_reservation
  show_ticket
  return_ticket
  promoter_view
  passed 'reserved, paid, ticketed, invoiced and refunded'
}

# ---- When things go wrong ----
# test_event <ticket types>: a new event on sale, made through Events and
# Places without showing it, for the cases that need one of their own.
test_event() {
  say 'Preparing an event of its own (Events and Places, not shown)...'
  (
    register_promoter
    create_event "Demo $1 $RANDOM"
    book_venue
    publish_event
    set_ticket_types "$2"
    printf 'EVENT_ID=%q TICKET_TYPE_ID=%q\n' "$EVENT_ID" "$TICKET_TYPE_ID" > "$TMP/test-event"
  ) > "$TMP/setup.log" 2>&1 || {
    cat "$TMP/setup.log"
    die 'could not prepare the event'
  }
  source "$TMP/test-event"
  forget_purchase
}

declined_card() {
  need EVENT_ID 'choose an event'
  step 'The client reserves one ticket'
  reserve_tickets_quietly 1
  step 'The bank declines the card: Billing answers 402, and nothing is charged'
  try_pay tok_decline_demo "$(new_uuid)"
  [[ $STATUS == 402 ]] || die "declined card: HTTP $STATUS, expected 402"
  demo_pass "POST /payments -> 402 ($(body .type))"
  call 200 client GET "/reservations/$RESERVATION_ID"
  check 'the reservation is still HELD: the ticket stays the client'"'"'s while they try again' '.status == "HELD"'
  step 'Another card works'
  try_pay tok_ok "$(new_uuid)"
  [[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
  PAYMENT_ID=$(body .paymentId)
  demo_pass "POST /payments -> 202"
  wait_tickets
  passed 'a declined card did not lose the reservation'
}

paid_twice() {
  local key
  need EVENT_ID 'choose an event'
  step 'The client reserves one ticket'
  reserve_tickets_quietly 1
  step 'The client clicks Pay, and the answer is slow, so they click again'
  key=$(new_uuid)
  try_pay tok_ok "$key"
  [[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
  PAYMENT_ID=$(body .paymentId)
  demo_pass "first click -> 202, payment $PAYMENT_ID"
  try_pay tok_ok "$key"
  [[ $STATUS == 202 ]] || die "second click: HTTP $STATUS, expected 202"
  check 'second click, same Idempotency-Key -> the same payment, not a new charge' ".paymentId == \"$PAYMENT_ID\""
  wait_tickets
  step 'A new payment for a reservation already paid: 409'
  try_pay tok_ok "$(new_uuid)"
  [[ $STATUS == 409 ]] || die "second payment: HTTP $STATUS, expected 409"
  demo_pass "POST /payments -> 409 ($(body .type))"
  call 200 client GET "/payments/$PAYMENT_ID"
  say "charged once: $(body .amount) EUR"
  passed 'the client was charged once'
}

last_ticket() {
  local EVENT_ID EVENT_TITLE TICKET_TYPE_ID n
  step 'An event with one ticket left'
  test_event 'last ticket' '[{"name":"Last one","price":"25.00","quantity":1}]'
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  say "$(body '.ticketTypes[0] | "\(.name): \(.available) left"')"
  step 'Two clients ask for it at the same moment'
  reserve_json 1 > "$TMP/json"
  for n in 1 2; do
    curl -sS --max-time 20 --config "$TMP/client.auth" -H 'Content-Type: application/json' --data-binary "@$TMP/json" \
      -o "$TMP/race$n" -w '%{http_code}' "$GATEWAY/reservations" > "$TMP/code$n" &
  done
  wait
  say "request 1: $(cat "$TMP/code1"), request 2: $(cat "$TMP/code2")"
  [[ $(cat "$TMP/code1")/$(cat "$TMP/code2") =~ ^(201/409|409/201)$ ]] || die 'expected one 201 and one 409'
  demo_pass 'one gets it (201), the other is told it is sold out (409)'
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  check 'nothing left, and nothing oversold' '.ticketTypes[0].available == 0'
  step 'The winner cancels: the ticket is back on sale'
  for n in 1 2; do [[ $(cat "$TMP/code$n") != 201 ]] || RESERVATION_ID=$(jq -r .reservationId "$TMP/race$n"); done
  call 204 client DELETE "/reservations/$RESERVATION_ID"
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  check 'one ticket available again' '.ticketTypes[0].available == 1'
  step 'Asking for more than there are: 409'
  call 409 client POST /reservations "$(reserve_json 5)"
  say "$(body '"\(.type): \(.detail)"')"
  passed 'the last ticket was sold once'
}

cancelled_reservation() {
  local i
  need EVENT_ID 'choose an event'
  step 'The client reserves one ticket and tries a card that is declined'
  reserve_tickets_quietly 1
  try_pay tok_decline_demo "$(new_uuid)"
  [[ $STATUS == 402 ]] || die "declined card: HTTP $STATUS, expected 402"
  demo_pass 'Billing knows the reservation (402 for the declined card)'
  step 'The client cancels the reservation, in another tab'
  call 204 client DELETE "/reservations/$RESERVATION_ID"
  step 'Then pays in the first tab: Billing has heard of the cancellation and refuses'
  # A card that is declined, so a slow cancellation cannot end in a real charge.
  for ((i = 0; i < 20; i++)); do
    try_pay tok_decline_demo "$(new_uuid)"
    [[ $STATUS == 402 ]] || break
    sleep 1
  done
  [[ $STATUS == 409 ]] || die "payment of a cancelled reservation: HTTP $STATUS, expected 409"
  demo_pass "POST /payments -> 409 ($(body .type))"
  forget_purchase
  passed 'nobody pays for a ticket they gave up'
}

no_access() {
  step 'Without a token: 401'
  call 401 - GET /tickets/me
  call 401 - GET /invoices/me
  step 'With a token that was tampered with: 401'
  sed 's/\.[^.]*"$/.invalid-signature"/' "$TMP/client.auth" > "$TMP/tampered.auth"
  call 401 tampered GET /tickets/me
  step "Someone else's ticket or invoice: 403"
  if [[ -f $TMP/other.auth ]]; then
    reserve_tickets_quietly 1
    call 403 other GET "/reservations/$RESERVATION_ID"
    call 204 client DELETE "/reservations/$RESERVATION_ID"
    forget_purchase
  else
    demo_skip 'needs a second account: set OTHER_TOKEN, or OTHER_EMAIL and OTHER_PASSWORD'
  fi
  passed 'only the owner gets in'
}

event_cancelled() {
  local EVENT_ID EVENT_TITLE TICKET_TYPE_ID RESERVATION_ID PAYMENT_ID TICKET_ID INVOICE_ID
  step 'An event with two tickets sold'
  test_event 'cancelled' '[{"name":"General","price":"25.00","quantity":10}]'
  reserve 2
  pay
  wait_tickets
  step 'The promoter cancels the event: Events tells Ticketing and Billing through the broker'
  call 204 promoter POST "/events/$EVENT_ID/cancel" '{"reason":"Demo: the artist is ill"}'
  step 'Ticketing cancels the tickets and Billing refunds them, with no one asking'
  wait_for 'the ticket is CANCELLED' client "/tickets/$TICKET_ID" '.status == "CANCELLED"'
  wait_for 'both tickets were refunded' client "/payments/$PAYMENT_ID" '.amountRefunded == "50.00"'
  call 409 client POST /reservations "$(reserve_json 1)"
  say "no more sales: $(body .type)"
  passed 'a cancelled event refunds everyone'
}

reserve_tickets_quietly() { # reserve <n> of the first ticket type of the chosen event
  request client GET "/ticketing/events/$EVENT_ID/availability"
  [[ $STATUS == 200 ]] || die "availability: HTTP $STATUS"
  TICKET_TYPE_ID=$(body '[.ticketTypes[] | select(.available >= '"$1"')][0].ticketTypeId // empty')
  [[ -n $TICKET_TYPE_ID ]] || die 'no ticket type has enough tickets left'
  forget_purchase
  reserve "$1"
}

outage() { # outage <scenario>: these stop containers, so only on Group 4's stack
  if [[ $DEMO_TARGET != local ]]; then
    demo_skip 'this stops containers, so it only runs on the local stack: DEMO_TARGET=local ./live.sh'
    return
  fi
  "$DEMO_DIR/scenarios/$1.sh"
}

status_line() {
  printf '\n%s--- %s: %s%s ---%s\n' "$DEMO_CYAN" "$DEMO_TARGET" "${EVENT_TITLE:-no event chosen}" \
    "${RESERVATION_ID:+, reservation ${RESERVATION_ID:0:8}}${PAYMENT_ID:+, paid}" "$DEMO_RESET"
}
menu() {
  cat << 'EOF'

  The normal flow
   1  The whole purchase, step by step
   2  Choose the event
   3  Reserve tickets
   4  Pay: tickets and invoice
   5  Show a ticket and its invoice
   6  Return a ticket: refund and credit note
   7  The promoter's sales and venue charges

  When things go wrong
   a  The card is declined
   b  The client clicks Pay twice
   c  Two clients want the last ticket
   d  The client pays a reservation they cancelled
   e  No token, a tampered token, someone else's data
   f  The event is cancelled after tickets are sold
   g  The broker goes down                (local stack)
   h  Events goes down: circuit breaker   (local stack)
   i  A database goes down: health checks (local stack)
   j  Follow one request through both     (local stack)

   t  Sign in again    q  Quit    Enter  this menu
EOF
}

preflight() {
  local code=0
  [[ $DEMO_TARGET == local ]] || return 0
  curl -sS -o /dev/null --connect-timeout 3 --max-time 5 "$GATEWAY/" 2> /dev/null || code=$?
  ((code == 7 || code == 28)) || return 0
  cat << EOF >&2
Nothing answers on $GATEWAY.
DEMO_TARGET=local needs Group 4's integrated stack. From a clone of their repository:

  node dcn_architecture/scripts/init-secrets.mjs
  docker compose -f compose.integration.yaml up -d --build

Wait until the containers are healthy, then run this again. Without DEMO_TARGET the
script uses the deployed system, which has everything except options g to j.
EOF
  exit 1
}

preflight
accounts
if [[ $DEMO_TARGET == aws && ${DEMO_YES:-} != yes ]]; then
  read -r -p 'This creates events, reservations and payments on the deployed system, with the fake card provider. Type yes: ' answer || exit 1
  [[ $answer == yes ]] || exit 1
fi
export DEMO_YES=yes
run sign_in_all
[[ -z ${DEMO_EVENT:-} ]] || run choose_event "$DEMO_EVENT"
menu
while :; do
  status_line
  read -r -p '  1-7, a-j, t, q > ' choice < /dev/tty || break
  case $choice in
    1) run purchase ;;
    2) run choose_event ;;
    3) run reserve_tickets ;;
    4) run pay_reservation ;;
    5) run show_ticket ;;
    6) run return_ticket ;;
    7) run promoter_view ;;
    a | A) run declined_card ;;
    b | B) run paid_twice ;;
    c | C) run -n last_ticket ;;
    d | D) run cancelled_reservation ;;
    e | E) run no_access ;;
    f | F) run -n event_cancelled ;;
    g | G) run outage broker-down ;;
    h | H) run outage events-down ;;
    i | I) run outage database-down ;;
    j | J) run outage trace ;;
    t | T)
      forget_accounts
      accounts
      run sign_in_all
      ;;
    q | Q) break ;;
    '') menu ;;
    *) say 'Choose one of the options.' ;;
  esac
done
