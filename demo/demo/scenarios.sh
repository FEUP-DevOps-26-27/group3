#!/usr/bin/env bash
set -uo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if [[ ! -t 0 ]]; then
  echo 'Interactive scenario demo requires a terminal. For unattended runs use test-scenarios.sh with configured variables.' >&2
  exit 2
fi
source "$root/lib/interactive.sh"
source "$root/lib/auth.sh"
source "$root/lib/select-ticket.sh"
echo 'Creates and cancels test reservations; optional venue-charge testing makes a payment.'
ensure_event || exit 1
ensure_attendee || exit 1
select_ticket_type "$EVENT_ID" purchase || exit 1
if ! ask_optional_token OTHER_TOKEN 'the second-attendee ownership check'; then unset OTHER_TOKEN OTHER_TOKEN_FILE; fi
if ask_optional_token PROMOTER_TOKEN 'promoter sales and venue-charge checks'; then
  read -r -p 'Pay an unpaid test venue charge too? [y/N]: ' answer || exit 1
  if [[ $answer == [yY] || $answer == [yY][eE][sS] ]]; then
    if [[ -z ${VENUE_CHARGE_ID:-} || $VENUE_CHARGE_ID == REPLACE_WITH_* ]]; then read -r -p 'Unpaid test venue charge ID: ' VENUE_CHARGE_ID || exit 1; fi
    [[ -n $VENUE_CHARGE_ID && $VENUE_CHARGE_ID != REPLACE_WITH_* ]] || {
      echo 'Venue charge ID required.' >&2
      exit 1
    }
    export VENUE_CHARGE_ID
    if [[ -z ${PAYMENT_TOKEN:-} || $PAYMENT_TOKEN == REPLACE_WITH_* ]]; then export PAYMENT_TOKEN=tok_ok; fi
  else unset VENUE_CHARGE_ID; fi
else unset PROMOTER_TOKEN PROMOTER_TOKEN_FILE VENUE_CHARGE_ID; fi
read -r -p 'Run these scenarios against the configured test services? Type yes: ' answer || exit 1
[[ $answer == yes ]] || {
  echo 'Scenarios not started.'
  exit 0
}
export E2E_TEST_DATA=yes
exec "$root/test-scenarios.sh"
