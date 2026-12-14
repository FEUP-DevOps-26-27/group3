#!/usr/bin/env bash
set -euo pipefail

: "${EVENTS_URL:?Set EVENTS_URL to the Events service base URL}"
ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
events=${EVENTS_URL%/}
[[ $events =~ ^https?://[^/]+(/.*)?$ && $ticketing =~ ^https?:// ]] || {
  echo 'Invalid service URL' >&2
  exit 2
}
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/auth.sh"
write_auth_config PROMOTER_TOKEN TOKEN_FILE "$tmp/curl.conf" || exit 2
start=$(date -u -d '+30 days' '+%Y-%m-%dT%H:%M:%SZ')
end=$(date -u -d '+30 days +2 hours' '+%Y-%m-%dT%H:%M:%SZ')
jq -n --arg start "$start" --arg end "$end" '{title:"System test event",description:"Draft event created by the system test",category:"OTHER",maxTickets:10,startDateTime:$start,endDateTime:$end}' > "$tmp/event.json"
status=$(curl -sS --connect-timeout 5 --max-time 20 --config "$tmp/curl.conf" -H 'Content-Type: application/json' --data-binary "@$tmp/event.json" -o "$tmp/response" -w '%{http_code}' "$events/events")
if [[ $status != 201 ]]; then
  echo "FAIL create event: HTTP $status" >&2
  cat "$tmp/response" >&2
  exit 1
fi
event_id=$(jq -er '.eventId | select(type == "string" and test("^[0-9a-fA-F-]{36}$"))' "$tmp/response") || {
  echo 'FAIL create event: response has no valid eventId' >&2
  exit 1
}
echo "Created draft event: $event_id (retained; no automatic deletion)"
fail=0
for target in "$events/events/$event_id" "${ticketing%/}/ticketing/events/$event_id/availability"; do
  status=$(curl -sS --connect-timeout 5 --max-time 20 --config "$tmp/curl.conf" -o "$tmp/response" -w '%{http_code}' "$target") || status=000
  if [[ $status == 200 ]] && jq -e --arg id "$event_id" '.eventId == $id' "$tmp/response" > /dev/null; then
    echo "PASS GET $target (200, event ID matches)"
  else
    echo "FAIL GET $target (HTTP $status or mismatched response; event propagation may be delayed)"
    fail=1
  fi
done
exit "$fail"
