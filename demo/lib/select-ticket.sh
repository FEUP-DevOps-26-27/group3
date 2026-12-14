#!/usr/bin/env bash
# Select an available ticket type using the configured attendee credentials.
select_ticket_type() {
  local event=$1 mode=${2:-purchase} ticketing tmp status count selection item
  [[ $event =~ ^[a-zA-Z0-9_-]+$ ]] || {
    echo 'Invalid event ID.' >&2
    return 1
  }
  tmp=$(
    umask 077
    mktemp -d
  ) || return 1
  if ! write_auth_config ATTENDEE_TOKEN TOKEN_FILE "$tmp/auth"; then
    rm -rf -- "$tmp"
    return 1
  fi
  ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
  ticketing=${ticketing%/}
  status=$(curl --config "$tmp/auth" -sS --connect-timeout 5 --max-time 15 -o "$tmp/availability" -w '%{http_code}' "$ticketing/ticketing/events/$event/availability") || {
    rm -rf -- "$tmp"
    echo 'Unable to reach Ticketing.' >&2
    return 1
  }
  if [[ $status != 200 ]]; then
    rm -rf -- "$tmp"
    echo "Availability request failed (HTTP $status)." >&2
    return 1
  fi
  if ! jq -e --arg event "$event" '.eventId == $event and .salesStatus == "OPEN" and (.ticketTypes | type == "array")' "$tmp/availability" > /dev/null; then
    rm -rf -- "$tmp"
    echo 'Event is not open for sales or availability response is invalid.' >&2
    return 1
  fi
  if [[ $mode == locking ]]; then
    jq '[.ticketTypes[] | select(.available == 1)]' "$tmp/availability" > "$tmp/types"
  else
    jq '[.ticketTypes[] | select(.available > 0)]' "$tmp/availability" > "$tmp/types"
  fi
  count=$(jq 'length' "$tmp/types")
  if [[ $count == 0 ]]; then
    rm -rf -- "$tmp"
    echo "No eligible ticket types available for $mode." >&2
    return 1
  fi
  echo 'Available ticket types:'
  jq -r 'to_entries[] | "  \(.key + 1)) \(.value.name) — \(.value.price) EUR; available: \(.value.available)"' "$tmp/types"
  while :; do
    read -r -p 'Choose a ticket type number (or q to cancel): ' selection || {
      rm -rf -- "$tmp"
      return 1
    }
    [[ $selection != q && $selection != Q ]] || {
      rm -rf -- "$tmp"
      return 1
    }
    if [[ $selection =~ ^[1-9][0-9]*$ ]] && ((${#selection} < 7 && 10#$selection <= count)); then break; fi
    echo "Enter a number from 1 to $count, or q."
  done
  item=$(jq -er --argjson n "$((10#$selection - 1))" '.[$n].ticketTypeId | select(type == "string" and test("^[a-fA-F0-9-]{36}$"))' "$tmp/types") || {
    rm -rf -- "$tmp"
    echo 'Invalid ticket type ID in response.' >&2
    return 1
  }
  rm -rf -- "$tmp"
  TICKET_TYPE_ID=$item
  export TICKET_TYPE_ID
}
