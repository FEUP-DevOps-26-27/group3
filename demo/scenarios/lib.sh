#!/usr/bin/env bash
# Shared by every scenario. Requests go through Group 4's Gateway, with tokens
# from their Users service, to the real services of every group.
#
# DEMO_TARGET=local (default): Group 4's compose.integration.yaml on this machine.
#   Accounts are created and given their roles automatically.
# DEMO_TARGET=aws: the deployed system. Set the accounts in the environment:
#   PROMOTER_EMAIL/PROMOTER_PASSWORD or PROMOTER_TOKEN, and the same for CLIENT_
#   (and, optionally, VENUE_MANAGER_, to create a venue instead of using one).
set -uo pipefail
DEMO_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
source "$DEMO_DIR/lib/output.sh"

DEMO_TARGET=${DEMO_TARGET:-local}
PROJECT=${DEMO_PROJECT:-dcn-integration}
case $DEMO_TARGET in
  local) GATEWAY=${GATEWAY:-http://localhost:8080} ;;
  aws) GATEWAY=${GATEWAY:-https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com} ;;
  *)
    echo 'DEMO_TARGET must be local or aws.' >&2
    exit 2
    ;;
esac
GATEWAY=${GATEWAY%/}
command -v jq > /dev/null || {
  echo 'jq is required.' >&2
  exit 2
}

umask 077
TMP=$(mktemp -d)
BODY=$TMP/body
CORRELATION_ID=''
STOPPED=''
cleanup() {
  local service
  for service in $STOPPED; do
    echo "Starting $service again."
    start_container "$service"
  done
  rm -rf -- "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# With DEMO_PAUSE=yes every step after the first waits for a key, so the
# presenter can talk. q stops the scenario.
STEP_COUNT=0
pause() {
  local key
  [[ ${DEMO_PAUSE:-} == yes && -r /dev/tty ]] || return 0
  read -r -s -n 1 -p "     ${DEMO_YELLOW}Enter: next step, q: stop${DEMO_RESET}" key < /dev/tty || return 0
  printf '\r\033[K' > /dev/tty
  [[ $key != [qQ] ]] || exit 130
}
step() {
  ((STEP_COUNT++ == 0)) || pause
  demo_heading "$*"
}
say() { printf '     %s\n' "$*"; }
die() {
  demo_fail "$*" >&2
  [[ ! -s $BODY ]] || { jq . "$BODY" 2> /dev/null || cat "$BODY"; } >&2
  exit 1
}
new_uuid() { uuidgen 2> /dev/null | tr 'A-F' 'a-f' || cat /proc/sys/kernel/random/uuid; }
body() { jq -r "$@" "$BODY"; }

# request <who> <method> <path> [json]: sets STATUS and $BODY. <who> is a name
# given to sign_in, or - for no token. Extra curl options go in OPTS.
OPTS=()
request() {
  local who=$1 method=$2 path=$3 json=${4:-}
  local -a opts=(-sS --connect-timeout 5 --max-time 30 -X "$method" -o "$BODY" -w '%{http_code}')
  [[ $who == - ]] || opts+=(--config "$TMP/$who.auth")
  [[ -z $CORRELATION_ID ]] || opts+=(-H "X-Correlation-Id: $CORRELATION_ID")
  [[ -z $json ]] || opts+=(-H 'Content-Type: application/json' --data-binary @-)
  : > "$BODY"
  STATUS=$(printf '%s' "$json" | curl "${opts[@]}" ${OPTS[@]+"${OPTS[@]}"} "$GATEWAY$path") || STATUS=000
}

# call <expected status> <who> <method> <path> [json]: fails the scenario on
# any other status. <expected> can list several: 201,409
call() {
  local expected=$1
  shift
  local as="as $1"
  [[ $1 != - ]] || as='without a token'
  request "$@"
  [[ ",$expected," == *",$STATUS,"* ]] || die "$2 $3 $as: HTTP $STATUS, expected $expected"
  demo_pass "$2 $3 $as -> $STATUS"
}

# check <what> <jq filter>: the last response must satisfy the filter.
check() {
  jq -e "$2" "$BODY" > /dev/null 2>&1 || die "$1"
  demo_pass "$1"
}

# wait_for <what> <who> <path> <jq filter>: polls until the filter is true.
wait_for() {
  local what=$1 who=$2 path=$3 filter=$4 i
  for ((i = 0; i < ${POLL_ATTEMPTS:-40}; i++)); do
    request "$who" GET "$path"
    if [[ $STATUS == 200 ]] && jq -e "$filter" "$BODY" > /dev/null 2>&1; then
      demo_pass "$what"
      return
    fi
    sleep 1
  done
  die "$what (timed out, last HTTP $STATUS)"
}

# ---- Containers (local only) ----
compose() { docker compose -p "$PROJECT" "$@"; }
local_only() {
  [[ $DEMO_TARGET == local ]] || {
    demo_skip 'this scenario stops containers, so it only runs with DEMO_TARGET=local'
    exit 0
  }
}
start_container() { # starts it and waits until it is healthy
  local i id
  compose start "$1" > /dev/null 2>&1 || return 1
  id=$(compose ps -q "$1")
  for ((i = 0; i < 60; i++)); do
    [[ $(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}healthy{{end}}' "$id") == healthy ]] && return
    sleep 1
  done
  return 1
}
stop_service() {
  compose stop -t 5 "$1" > /dev/null 2>&1 || die "could not stop $1"
  STOPPED="$STOPPED $1"
  say "stopped container $1"
}
start_service() {
  start_container "$1" || die "could not start $1"
  STOPPED=" $STOPPED "
  STOPPED=${STOPPED/ $1 / }
  say "started container $1"
}
# A service's /health/ready, from inside: it is not routed by the Gateway.
readiness() { # readiness <container> <port>: sets STATUS and $BODY
  compose exec -T "$1" node -e \
    "fetch('http://127.0.0.1:$2/health/ready').then(async r=>console.log(r.status+'\n'+await r.text())).catch(()=>console.log('000'))" \
    > "$TMP/ready" 2> /dev/null
  STATUS=$(head -1 "$TMP/ready")
  tail -n +2 "$TMP/ready" > "$BODY"
}
wait_ready() { # wait_ready <container> <port> <status>
  local i
  for ((i = 0; i < 40; i++)); do
    readiness "$1" "$2"
    [[ $STATUS == "$3" ]] && {
      demo_pass "$1 /health/ready -> $STATUS $(jq -c .checks "$BODY")"
      return
    }
    sleep 1
  done
  die "$1 /health/ready: HTTP $STATUS, expected $3"
}

# ---- Accounts ----
claims() { # claims <who>: the payload of that user's token
  sed -n 's/.*Bearer [^.]*\.\([^.]*\)\..*/\1/p' "$TMP/$1.auth" |
    jq -R 'gsub("-";"+") | gsub("_";"/") | . + ("=" * ((4 - length % 4) % 4)) | @base64d | fromjson'
}
login() { # login <who> <email> <password>
  request - POST /users/login "$(LOGIN_PASSWORD=$3 jq -n --arg e "$2" '{email:$e,password:env.LOGIN_PASSWORD}')"
  [[ $STATUS == 200 ]] || return 1
  printf 'header = "Authorization: Bearer %s"\n' "$(body .access_token)" > "$TMP/$1.auth"
  : > "$BODY"
}
local_account() { # local_account <who> <role>
  local file=$DEMO_DIR/.env.accounts email password
  # Random credentials of this machine's stack, kept so each run reuses them.
  [[ -f $file ]] || printf 'DEMO_RUN=%s\nDEMO_PASSWORD=Aa1!%s\n' "$(new_uuid | cut -c1-8)" "$(new_uuid)" > "$file"
  source "$file"
  email="demo-$1-$DEMO_RUN@example.org"
  password=$DEMO_PASSWORD
  if ! login "$1" "$email" "$password"; then
    request - POST /users/register "$(LOGIN_PASSWORD=$password jq -n --arg e "$email" --arg n "Demo $1" '{name:$n,email:$e,password:env.LOGIN_PASSWORD}')"
    [[ $STATUS == 201 ]] || die "could not register $email (HTTP $STATUS); is the integrated stack up?"
    login "$1" "$email" "$password" || die "could not sign in as $email"
  fi
  if ! claims "$1" | jq -e --arg r "$2" '.roles | tostring | contains($r)' > /dev/null; then
    compose exec -T users node -e \
      "require('./src/index.js').handler({task:'grantRole',email:'$email',add:['$2']}).then(r=>process.exit(r&&r.error?1:0))" \
      > /dev/null 2>&1 || die "could not give $email the role $2"
    login "$1" "$email" "$password" || die "could not sign in as $email"
  fi
}
# sign_in <who> <role>: a token for client, other, promoter or venue_manager.
sign_in() {
  local who=$1 role=$2 prefix token email password
  prefix=$(tr 'a-z' 'A-Z' <<< "$who")
  token=${prefix}_TOKEN email=${prefix}_EMAIL password=${prefix}_PASSWORD
  if [[ -n ${!email:-} && -n ${!password:-} ]]; then
    login "$who" "${!email}" "${!password}" || die "could not sign in as $who (HTTP $STATUS)"
  elif [[ -n ${!token:-} ]]; then
    printf 'header = "Authorization: Bearer %s"\n' "${!token}" > "$TMP/$who.auth"
  elif [[ $DEMO_TARGET == local ]]; then
    local_account "$who" "$role"
  else
    echo "Set ${prefix}_EMAIL and ${prefix}_PASSWORD, or ${prefix}_TOKEN." >&2
    exit 2
  fi
  claims "$who" | jq -e --arg r "$role" '.roles | tostring | contains($r)' > /dev/null ||
    die "the account for $who does not have the role $role"
  say "$who signed in, roles: $(claims "$who" | jq -r '.roles | if type == "array" then join(",") else . end')"
}
confirm_aws() {
  [[ $DEMO_TARGET == aws && ${DEMO_YES:-} != yes ]] || return 0
  local answer
  read -r -p 'This creates events, bookings and payments on the deployed system. Type yes: ' answer || exit 1
  [[ $answer == yes ]] || exit 1
}

# ---- Building blocks ----
nif() { # a valid Portuguese tax number, as Group 2 checks it
  local d s=0 i c
  d="2$(printf '%07d' $(((RANDOM * 32768 + RANDOM) % 10000000)))"
  for i in 0 1 2 3 4 5 6 7; do s=$((s + ${d:i:1} * (9 - i))); done
  c=$((11 - s % 11))
  ((c < 10)) || c=0
  echo "$d$c"
}
register_promoter() {
  call 201,409 promoter POST /promoters "$(jq -n --arg t "$(nif)" '{taxId:$t,contactEmail:"demo-promoter@example.org"}')"
}
create_event() { # create_event <title>: a draft, 30 to 730 days from now; sets EVENT_ID
  call 201 promoter POST /events "$(jq -n --arg t "$1" --argjson d $((30 + RANDOM % 700)) '
    (now + $d * 86400 | strftime("%Y-%m-%d")) as $day
    | {title:$t,description:"Demo event",category:"MUSIC",maxTickets:100,
       startDateTime:($day + "T20:00:00Z"),endDateTime:($day + "T23:00:00Z")}')"
  EVENT_ID=$(body .eventId)
  say "event $EVENT_ID"
}
book_venue() { # sets VENUE_ID and BOOKING_ID
  if [[ -f $TMP/venue_manager.auth ]]; then
    call 201 venue_manager POST /venues "$(jq -n --arg n "Demo Hall $RANDOM" '{name:$n,
      address:{street:"Rua do Teste 1",postalCode:"4000-001",city:"Porto"},
      coordinates:{latitude:41.15,longitude:-8.61},capacity:800,area:1200,pricePerDay:"900.00",
      type:"auditorium",images:[],equipment:[],rooms:[]}')"
    VENUE_ID=$(body .id)
  else
    call 200 promoter GET "/events/$EVENT_ID/places"
    VENUE_ID=$(body '[.. | objects | .placeId? // empty][0] // empty')
    [[ -n $VENUE_ID ]] || die 'no venue is free on that day'
  fi
  call 200 promoter PUT "/events/$EVENT_ID/place" "$(jq -n --arg v "$VENUE_ID" '{placeId:$v}')"
  BOOKING_ID=$(body .reservationId)
  say "venue $(body '.placeName // empty'), booking $BOOKING_ID"
}
publish_event() { call 204 promoter POST "/events/$EVENT_ID/publish"; }
set_ticket_types() { # set_ticket_types <json array>; sets TICKET_TYPE_ID to the first
  # Ticketing learns of the event from a message, so it may need a moment.
  local i
  for ((i = 0; i < 30; i++)); do
    request promoter PUT "/ticketing/events/$EVENT_ID/ticket-types" "{\"ticketTypes\":$1}"
    [[ $STATUS == 404 ]] || break
    sleep 1
  done
  [[ $STATUS == 200 ]] || die "ticket types: HTTP $STATUS"
  demo_pass "PUT /ticketing/events/{eventId}/ticket-types as promoter -> 200"
  TICKET_TYPE_ID=$(body '.ticketTypes[0].ticketTypeId')
}
# on_sale <title> <ticket types>: everything up to open sales, in few lines.
on_sale() {
  step "Setup: $1, on sale"
  sign_in promoter promoter
  sign_in client client
  [[ $DEMO_TARGET == aws && -z ${VENUE_MANAGER_TOKEN:-}${VENUE_MANAGER_EMAIL:-} ]] || sign_in venue_manager venue-manager
  confirm_aws
  register_promoter
  create_event "$1"
  book_venue
  publish_event
  set_ticket_types "$2"
}
reserve_json() { jq -n --arg e "$EVENT_ID" --arg t "$TICKET_TYPE_ID" --argjson q "$1" '{eventId:$e,items:[{ticketTypeId:$t,quantity:$q}]}'; }
# An event Ticketing has no copy of, so it must ask Events (Group 2).
reserve_unknown_event() { request client POST /reservations "$(EVENT_ID=$(new_uuid) && TICKET_TYPE_ID=$(new_uuid) && reserve_json 1)"; }
reserve() { # reserve <quantity>: sets RESERVATION_ID
  call 201 client POST /reservations "$(reserve_json "$1")"
  RESERVATION_ID=$(body .reservationId)
  say "reservation $RESERVATION_ID, total $(body .total) EUR, $(body .status)"
}
payment_json() { jq -n --arg r "$RESERVATION_ID" --arg t "$1" '{reservationId:$r,paymentToken:$t,billingDetails:{name:"Demo Client",address:"Rua da Demo 1, Porto"}}'; }
# try_pay <card token> <idempotency key>: retries only while Billing does not
# know the reservation yet, as the API tells clients to.
try_pay() {
  local i
  OPTS=(-H "Idempotency-Key: $2")
  for ((i = 0; i < 30; i++)); do
    request client POST /payments "$(payment_json "$1")"
    [[ $STATUS == 422 ]] && jq -e '.type == "/problems/unknown-reservation"' "$BODY" > /dev/null 2>&1 || break
    sleep 1
  done
  OPTS=()
}
pay() { # sets PAYMENT_ID
  try_pay tok_ok "$(new_uuid)"
  [[ $STATUS == 202 ]] || die "payment: HTTP $STATUS, expected 202"
  PAYMENT_ID=$(body .paymentId)
  demo_pass "POST /payments as client -> 202"
  say "payment $PAYMENT_ID, $(body .amount) EUR, $(body .status)"
}
wait_tickets() { # sets TICKET_ID
  wait_for 'Ticketing received PaymentAuthorised and issued the tickets' client "/reservations/$RESERVATION_ID" '.status == "CONFIRMED" and (.ticketIds | length) > 0'
  TICKET_ID=$(body '.ticketIds[0]')
  wait_for 'Billing received TicketsIssued, captured the payment and issued the invoice' client "/payments/$PAYMENT_ID" '.status == "CAPTURED" and .invoiceId != null'
  INVOICE_ID=$(body .invoiceId)
}
passed() { printf '\n%s%s%s\n' "$DEMO_GREEN" "Scenario passed: $*" "$DEMO_RESET"; }
