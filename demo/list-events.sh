#!/usr/bin/env bash
set -euo pipefail
base=${EVENTS_URL:-https://lo3ybtubmd.execute-api.eu-north-1.amazonaws.com}
curl --fail --silent --show-error --connect-timeout 5 --max-time 15 "${base%/}/events" | jq -e 'if (.items | type) == "array" and (.total | type) == "number" then {total, page, limit, items: [.items[] | {eventId, title, status, startDateTime}]} else error("Unexpected events response") end'
