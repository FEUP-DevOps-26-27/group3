#!/usr/bin/env bash
set -uo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
failures=0
"$root/health.sh" || ((failures += 1))
"$root/events.sh" || ((failures += 1))
"$root/grafana.sh"
if ((failures)); then
  echo "Overview: $failures failed step(s)."
  exit 1
fi
echo 'Overview checks passed.'
