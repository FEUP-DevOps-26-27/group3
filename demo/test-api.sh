#!/usr/bin/env bash
set -uo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/output.sh"

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 OPENAPI_JSON [BASE_URL]" >&2
  exit 2
fi
spec=$1
if [[ $# -eq 1 ]]; then
  case $(jq -r '.info.title // ""' "$spec" 2> /dev/null) in
    "Billing API") base=https://billing.13-53-98-231.sslip.io ;;
    "Ticketing API") base=https://ticketing.13-53-98-231.sslip.io ;;
    *)
      echo "BASE_URL is required for this specification" >&2
      exit 2
      ;;
  esac
else
  base=${2%/}
fi
if [[ ! -f $spec ]] || ! jq -e '.paths | type == "object"' "$spec" > /dev/null; then
  echo "Invalid OpenAPI specification: $spec" >&2
  exit 2
fi
if [[ ! $base =~ ^https?:// ]]; then
  echo "BASE_URL must start with http:// or https://" >&2
  exit 2
fi
if [[ $base == */health/live || $base == */health/ready || $base == */metrics ]]; then
  echo "BASE_URL must be the service root, not an endpoint URL: $base" >&2
  exit 2
fi
failures=0
count=0
while IFS=$'\t' read -r path expected mode; do
  [[ $mode == skip ]] && {
    demo_skip "GET $path (authentication required; no documented 401)"; continue
  }
  [[ $path == /metrics && ${SKIP_METRICS:-0} == 1 ]] && {
    demo_skip "GET /metrics (checked via Prometheus)"; continue
  }
  [[ $path == *'{'* ]] && {
    demo_skip "$path (path parameters required)"; continue
  }
  ((count += 1))
  status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --connect-timeout 5 --max-time 15 "$base$path") || status=000
  if [[ ",$expected," == *",$status,"* ]]; then
    demo_pass "GET $path ($status)"
  else
    demo_fail "GET $path (got $status; expected $expected)"
    ((failures += 1))
  fi
done < <(jq -r '. as $doc | .paths | to_entries[] | select(.value.get != null) | . as $entry | ($entry.value.get.security // $doc.security // []) as $security | if ($security | length) > 0 then [$entry.key, (if $entry.value.get.responses["401"] then "401" else "-" end), (if $entry.value.get.responses["401"] then "auth" else "skip" end)] else [$entry.key, ([$entry.value.get.responses | keys[] | select(test("^2[0-9][0-9]$"))] | join(",")), "public"] end | select(.[1] != "") | @tsv' "$spec")
while IFS=$'\t' read -r method path; do
  demo_skip "$method $path (state-changing operation)"
done < <(jq -r '.paths | to_entries[] | .key as $path | .value | keys[] | select(. == "post" or . == "put" or . == "patch" or . == "delete") | [ascii_upcase, $path] | @tsv' "$spec")
echo "$count checks, $failures failures"
[[ $count -gt 0 && $failures -eq 0 ]]
