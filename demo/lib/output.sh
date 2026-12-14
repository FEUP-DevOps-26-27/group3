#!/usr/bin/env bash
# Colour only interactive output; NO_COLOR and TERM=dumb always disable it.
DEMO_GREEN='' DEMO_RED='' DEMO_YELLOW='' DEMO_CYAN='' DEMO_RESET=''
if [[ -t 1 && -z ${NO_COLOR+x} && ${TERM:-dumb} != dumb ]]; then
  DEMO_GREEN=$'\033[32m'
  DEMO_RED=$'\033[31m'
  DEMO_YELLOW=$'\033[33m'
  DEMO_CYAN=$'\033[36m'
  DEMO_RESET=$'\033[0m'
fi
demo_pass() { printf '%sPASS%s %s\n' "$DEMO_GREEN" "$DEMO_RESET" "$*"; }
demo_fail() { printf '%sFAIL%s %s\n' "$DEMO_RED" "$DEMO_RESET" "$*"; }
demo_skip() { printf '%sSKIP%s %s\n' "$DEMO_YELLOW" "$DEMO_RESET" "$*"; }
demo_heading() { printf '\n%s=== %s ===%s\n' "$DEMO_CYAN" "$*" "$DEMO_RESET"; }
