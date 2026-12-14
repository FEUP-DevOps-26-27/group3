#!/usr/bin/env bash
# Inputs remain in the process environment for this command only.
ensure_event() {
  if [[ -z ${EVENT_ID:-} || $EVENT_ID == REPLACE_WITH_* ]]; then
    read -r -p 'Test event ID: ' EVENT_ID || return 1
    export EVENT_ID
  fi
  [[ -n $EVENT_ID && $EVENT_ID != REPLACE_WITH_* ]] || {
    echo 'Event ID required.' >&2
    return 1
  }
}
ensure_attendee() {
  if [[ -z ${ATTENDEE_TOKEN:-} && -z ${TOKEN_FILE:-} ]]; then
    read -r -s -p 'Attendee token (input hidden): ' ATTENDEE_TOKEN || return 1
    printf '\n'
    export ATTENDEE_TOKEN
  fi
  [[ -n ${ATTENDEE_TOKEN:-} || -n ${TOKEN_FILE:-} ]] || {
    echo 'Attendee token required.' >&2
    return 1
  }
}
ask_optional_token() {
  local var=$1 label=$2 answer
  read -r -p "Run $label? [y/N]: " answer || return 1
  if [[ $answer != [yY] && $answer != [yY][eE][sS] ]]; then
    unset "$var"
    return 1
  fi
  if [[ -z ${!var:-} ]]; then
    read -r -s -p "$label token (input hidden): " "$var" || return 1
    printf '\n'
  fi
  [[ -n ${!var:-} ]] || {
    echo 'Token missing; skipping.'
    return 1
  }
  export "$var"
}
