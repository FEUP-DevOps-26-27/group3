#!/bin/sh
# Entrypoint of the local broker: fills the users' passwords in the
# definitions from the environment (see .env), then starts RabbitMQ as usual.
set -eu
sed \
  -e "s|\${RABBITMQ_ADMIN_PASSWORD}|$RABBITMQ_ADMIN_PASSWORD|g" \
  -e "s|\${RABBITMQ_TICKETING_PASSWORD}|$RABBITMQ_TICKETING_PASSWORD|g" \
  -e "s|\${RABBITMQ_BILLING_PASSWORD}|$RABBITMQ_BILLING_PASSWORD|g" \
  /etc/rabbitmq/definitions.template.json > /etc/rabbitmq/definitions.json
exec docker-entrypoint.sh "$@"
