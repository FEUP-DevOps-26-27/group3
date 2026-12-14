#!/usr/bin/env bash
# Write a private curl config without passing tokens as command-line arguments.
write_auth_config() {
  local var=$1 filevar=$2 output=$3 value=${!1:-} path=${!2:-}
  if [[ -z $value && -n $path ]]; then
    [[ -f $path && -r $path ]] || {
      echo "Cannot read $filevar file." >&2
      return 1
    }
    IFS= read -r value < "$path" || [[ -n ${value:-} ]]
  fi
  [[ -n ${value:-} && $value != REPLACE_WITH_* && $value != *$'\r'* && $value != *$'\n'* && $value != *'"'* && $value != *'\'* ]] || {
    echo "Set $var (or $filevar) to a valid token." >&2
    return 1
  }
  printf 'header = "Authorization: Bearer %s"\n' "$value" > "$output"
}
