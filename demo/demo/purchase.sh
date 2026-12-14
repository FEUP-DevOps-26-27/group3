#!/usr/bin/env bash
set -uo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if [[ ! -t 0 ]]; then
  echo 'Interactive purchase demo requires a terminal. For unattended runs use test-purchase.sh with configured variables.' >&2
  exit 2
fi
echo 'Creates a reservation and payment, then returns the ticket.'
echo 'Use a published test event and a confirmed fake payment provider.'
source "$root/lib/interactive.sh"
ensure_event || exit 1
ensure_attendee || exit 1
source "$root/lib/auth.sh"
source "$root/lib/select-ticket.sh"
select_ticket_type "$EVENT_ID" purchase || exit 1
if [[ -z ${PAYMENT_TOKEN:-} || $PAYMENT_TOKEN == REPLACE_WITH_* ]]; then export PAYMENT_TOKEN=tok_ok; fi
echo 'Using the configured fake-provider payment token (defaults to tok_ok).'
[[ -n $EVENT_ID && -n $TICKET_TYPE_ID && -n $PAYMENT_TOKEN ]] || {
  echo 'Missing fixture; purchase not started.' >&2
  exit 1
}
read -r -p 'Run against the configured test services? Type yes to continue: ' answer || exit 1
[[ $answer == yes ]] || {
  echo 'Purchase not started.'
  exit 1
}
export E2E_TEST_DATA=yes
exec "$root/test-purchase.sh"
