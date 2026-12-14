#!/usr/bin/env bash
set -uo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/lib/output.sh"
demo_heading "Service health, API access and metrics targets"
"$root/test-system.sh"
