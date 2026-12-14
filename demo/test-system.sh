#!/usr/bin/env bash
set -uo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/lib/output.sh"

billing=${BILLING_URL:-https://billing.13-53-98-231.sslip.io}
ticketing=${TICKETING_URL:-https://ticketing.13-53-98-231.sslip.io}
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
failures=0

check_health() {
  local name=$1 base=${2%/} path status
  for path in /health/live /health/ready; do
    status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --connect-timeout 5 --max-time 15 "$base$path") || status=000
    if [[ $status == 200 ]]; then
      demo_pass "$name $path ($status)"
    else
      demo_fail "$name $path ($status; expected 200)"
      ((failures += 1))
    fi
  done
}

check_health Billing "$billing"
check_health Ticketing "$ticketing"

echo 'Billing OpenAPI checks:'
SKIP_METRICS=1 "$root/test-api.sh" "${BILLING_SPEC:-$root/../services/apps/billing/openapi.json}" "$billing" || ((failures += 1))
if [[ -f ${TICKETING_SPEC:-$root/../services/apps/ticketing/openapi.json} ]]; then
  echo 'Ticketing OpenAPI checks:'
  SKIP_METRICS=1 "$root/test-api.sh" "${TICKETING_SPEC:-$root/../services/apps/ticketing/openapi.json}" "$ticketing" || ((failures += 1))
else
  demo_skip 'Ticketing OpenAPI checks: provide services/apps/ticketing/openapi.json or set TICKETING_SPEC'
fi

echo 'Prometheus metrics targets:'
prometheus=${PROMETHEUS_URL:-http://127.0.0.1:9090}
targets=$(curl --silent --show-error --fail --connect-timeout 5 --max-time 15 "${prometheus%/}/api/v1/targets") || targets=''
if [[ -z $targets ]] || ! jq -e '.status == "success" and (.data.activeTargets | type == "array")' <<< "$targets" > /dev/null 2>&1; then
  demo_fail 'Prometheus unavailable: start the SSH tunnel using nix develop'
  ((failures += 1))
else
  for service in billing ticketing; do
    if jq -e --arg service "$service" '[.data.activeTargets[] | select((.scrapeUrl | test("^https?://" + $service + "(:|/)") ) and .health == "up")] | length > 0' <<< "$targets" > /dev/null; then
      demo_pass "$service metrics target is up"
    else
      demo_fail "$service metrics target missing or unhealthy"
      ((failures += 1))
    fi
  done
fi

echo "System test: $failures failed groups or health checks"
[[ $failures -eq 0 ]]
