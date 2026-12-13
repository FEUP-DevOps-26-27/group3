#!/bin/sh
# Creates the local .env files that hold the passwords, which are never
# committed:
#   .env                   from .env.example, each change-me replaced by a
#                          random value
#   apps/<service>/.env    from apps/<service>/.env.example, each ${NAME}
#                          replaced by the value of NAME in .env
# A file that already exists is kept; pass --force to write it again (an
# existing database volume keeps its old passwords: `docker compose down -v`).
set -eu
cd "$(dirname "$0")/.."

force=false
[ "${1:-}" = "--force" ] && force=true

if [ -f .env ] && [ "$force" = false ]; then
  echo "kept    .env"
else
  while IFS= read -r line; do
    case "$line" in
      *=change-me) echo "${line%=change-me}=$(openssl rand -hex 16)" ;;
      *) echo "$line" ;;
    esac
  done < .env.example > .env
  echo "created .env"
fi

for service in ticketing billing; do
  target="apps/$service/.env"
  if [ -f "$target" ] && [ "$force" = false ]; then
    echo "kept    $target"
    continue
  fi
  cp "apps/$service/.env.example" "$target.tmp"
  grep -E '^[A-Z_]+=' .env | while IFS='=' read -r name value; do
    sed "s|\${$name}|$value|g" "$target.tmp" > "$target.tmp2"
    mv "$target.tmp2" "$target.tmp"
  done
  mv "$target.tmp" "$target"
  echo "created $target"
done
