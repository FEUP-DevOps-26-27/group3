#!/usr/bin/env bash
# The live demo: a menu of steps on the deployed system, each one pausing so the
# presenter can talk. One account with the client, promoter and venue-manager
# roles is enough: DEMO_TOKEN, or DEMO_EMAIL and DEMO_PASSWORD, or the prompt.
# DEMO_EVENT (a title or an id) chooses the event at the start.
# DEMO_TARGET=local runs it on Group 4's stack instead, as the scenarios do.
DEMO_TARGET=${DEMO_TARGET:-aws}
source "$(dirname -- "${BASH_SOURCE[0]}")/scenarios/lib.sh"
[[ -t 0 && -t 1 ]] || {
  echo 'live.sh needs a terminal.' >&2
  exit 2
}
export DEMO_TARGET DEMO_PAUSE=yes

STATE_VARS='EVENT_ID EVENT_TITLE TICKET_TYPE_ID RESERVATION_ID PAYMENT_ID TICKET_ID INVOICE_ID'
for var in $STATE_VARS; do printf -v "$var" ''; done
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
  for var in $STATE_VARS; do printf '%s=%q\n' "$var" "${!var}"; done > "$STATE"
}
# run <command>: in a subshell, so that a failed check or q returns to the menu.
run() {
  local code
  trap ':' INT
  (
    trap - INT
    trap save_state EXIT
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
  step 'Signing in: Users service (Group 4)'
  sign_in client client
  sign_in promoter promoter
  if [[ $DEMO_TARGET == local ]] || claims client | jq -e '.roles | tostring | contains("venue-manager")' > /dev/null; then
    sign_in venue_manager venue-manager
  fi
  say "token valid until $(claims client | jq -r '.exp | localtime | strftime("%H:%M")')"
}

# ---- Menu actions ----
who_am_i() {
  step 'Who is signed in: the token comes from Users (Group 4)'
  say "$(claims client | jq -c '{sub, email, roles, iss}')"
  step 'Without a token: 401'
  call 401 - GET /tickets/me
  call 401 - GET /invoices/me
  step 'With the token: allowed'
  call 200 client GET /tickets/me
  say "$(body .total) tickets"
  call 200 client GET /invoices/me
  say "$(body .total) invoices"
}

choose_event() {
  local page=1 n wanted list=$TMP/onsale id
  step 'Events on sale: published in Events (Group 2), with what Ticketing has left'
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

reserve_tickets() {
  local n i quantity
  need EVENT_ID 'choose an event'
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  n=$(body '.ticketTypes | length')
  ((n > 0)) || die 'this event has no ticket types'
  body -r '.ticketTypes | to_entries[] | "     \(.key + 1)) \(.value.name): \(.value.available) left at \(.value.price) EUR"'
  pick i "$n" 'Ticket type'
  TICKET_TYPE_ID=$(body -r --argjson i "$((i - 1))" '.ticketTypes[$i].ticketTypeId')
  while :; do
    ask quantity 'How many' 2
    [[ $quantity =~ ^[1-9][0-9]?$ ]] && break
  done
  step "The client reserves $quantity: Ticketing holds them while the client pays"
  forget_purchase
  reserve "$quantity"
}

pay_reservation() {
  local card key
  need RESERVATION_ID 'reserve tickets'
  say '1) a card that works (tok_ok)'
  say '2) a card the bank declines (tok_decline_demo)'
  pick card 2 'Card'
  if ((card == 2)); then
    step 'The bank declines the card: Billing answers 402'
    try_pay tok_decline_demo "$(new_uuid)"
    [[ $STATUS == 402 ]] || die "declined card: HTTP $STATUS, expected 402"
    demo_pass "POST /payments -> 402 ($(body .type))"
    call 200 client GET "/reservations/$RESERVATION_ID"
    check 'the reservation is still HELD, so the client can try another card' '.status == "HELD"'
    return
  fi
  step 'The client pays: Billing authorises the payment'
  key=$(new_uuid)
  try_pay tok_ok "$key"
  [[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
  PAYMENT_ID=$(body .paymentId)
  demo_pass "POST /payments -> 202"
  say "payment $PAYMENT_ID, $(body .amount) EUR, $(body .status)"
  step 'The same request again, as after a timeout: the same Idempotency-Key, one charge'
  try_pay tok_ok "$key"
  [[ $STATUS == 202 ]] || die "repeated payment: HTTP $STATUS, expected 202"
  check "the same payment $PAYMENT_ID" ".paymentId == \"$PAYMENT_ID\""
  step 'Through the broker: Ticketing issues the tickets, then Billing captures and invoices'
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
  step 'The ticket: Ticketing, with the venue read from Places (Group 5)'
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
  call 200 client GET "/tickets/$TICKET_ID"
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
  step "The client returns the ticket ($price EUR): Ticketing, then Billing refunds it"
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

sales() {
  need EVENT_ID 'choose an event'
  step "The promoter's sales for $EVENT_TITLE: Ticketing"
  call 200 promoter GET "/ticketing/events/$EVENT_ID/sales"
  body -r '"     sales \(.salesStatus), \(.taken) of \(.maxTickets) taken",
    (.ticketTypes[] | "     \(.name): \(.sold) sold, \(.returned) returned, \(.held) held, \(.available) available")'
}

venue_charges() {
  step "The promoter's venue charges: Billing${EVENT_ID:+, for $EVENT_TITLE}"
  call 200 promoter GET "/venue-charges${EVENT_ID:+?eventId=$EVENT_ID}"
  (($(body '.items | length') > 0)) || say 'no venue charges'
  body -r '.items[:10][] | "     \(.amount) EUR, due \(.amountDue) EUR, \(.status), last day \(.lastDay)"'
}

new_event() {
  local title
  ask title 'Title' "Demo concert $RANDOM"
  step '1. The promoter creates the event: Events (Group 2)'
  register_promoter
  create_event "$title"
  EVENT_TITLE=$title TICKET_TYPE_ID=''
  forget_purchase
  step '2. The promoter books a venue: Events calls Places (Group 5)'
  book_venue
  step '3. BookingConfirmed reaches Billing, which charges the venue to the promoter'
  wait_for 'the venue charge exists' promoter "/venue-charges?eventId=$EVENT_ID" '.items | length > 0'
  local charge
  charge=$(body '.items[0].chargeId')
  say "charge $charge, $(body '.items[0].amountDue') EUR, $(body '.items[0].status')"
  OPTS=(-H "Idempotency-Key: $(new_uuid)")
  call 201 promoter POST "/venue-charges/$charge/payments" '{"paymentToken":"tok_ok","billingDetails":{"name":"Demo Promoter","address":"Rua da Demo 2, Porto"}}'
  OPTS=()
  wait_for 'the venue charge is paid' promoter "/venue-charges?eventId=$EVENT_ID" '.items[0].status == "PAID"'
  step '4. The promoter publishes it: EventPublished reaches Ticketing, which opens the sales'
  publish_event
  set_ticket_types '[{"name":"General","price":"25.00","quantity":80},{"name":"VIP","price":"60.00","quantity":20}]'
  call 200 client GET "/ticketing/events/$EVENT_ID/availability"
  body -r '.ticketTypes[] | "     \(.name): \(.available) left at \(.price) EUR"'
}

scenario() {
  local names='end-to-end access payment-problems last-ticket event-cancelled seed' outages='broker-down events-down database-down trace'
  local -a list
  local name i=0 n note
  read -r -a list <<< "$names $outages"
  for name in "${list[@]}"; do
    ((++i))
    note=''
    [[ $DEMO_TARGET == local || " $outages " != *" $name "* ]] || note=' (local stack only)'
    printf '     %2d) %-17s %s%s\n' "$i" "$name" "$(sed -n '2s/^# //p' "$DEMO_DIR/scenarios/$name.sh")" "$note"
  done
  pick n "${#list[@]}" 'Scenario'
  DEMO_YES=yes "$DEMO_DIR/scenarios/${list[n - 1]}.sh"
}

status_line() {
  printf '\n%s--- %s: %s%s ---%s\n' "$DEMO_CYAN" "$DEMO_TARGET" "${EVENT_TITLE:-no event chosen}" \
    "${RESERVATION_ID:+, reservation ${RESERVATION_ID:0:8}}${PAYMENT_ID:+, paid}" "$DEMO_RESET"
}
menu() {
  cat << 'EOF'

   1  Who am I, and calls without a token
   2  Choose an event on sale
   3  Create an event, book and pay its venue, open sales
   4  What is left of the event
   5  Reserve tickets
   6  Pay, and wait for the tickets and the invoice
   7  Show a ticket and its invoice
   8  Return a ticket
   9  Promoter: sales of the event
  10  Promoter: venue charges
   s  Run a whole scenario, step by step
   t  Sign in again
   q  Quit
   Enter shows this menu again
EOF
}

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
  read -r -p '  1-10, s, t, q > ' choice < /dev/tty || break
  case $choice in
    1) run who_am_i ;;
    2) run choose_event ;;
    3) run new_event ;;
    4) run availability ;;
    5) run reserve_tickets ;;
    6) run pay_reservation ;;
    7) run show_ticket ;;
    8) run return_ticket ;;
    9) run sales ;;
    10) run venue_charges ;;
    s | S) run scenario ;;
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
