#!/usr/bin/env bash
# Health checks: a service that lost its database says so, and recovers.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
local_only
step 'Both services are ready'
wait_ready g3-ticketing 8081 200
wait_ready g3-billing 8082 200

step "Billing's database stops: 503, while Ticketing is not affected"
stop_service g3-billing-db
wait_ready g3-billing 8082 503
wait_ready g3-ticketing 8081 200

step 'The database is back: Billing recovers without a restart'
start_service g3-billing-db
wait_ready g3-billing 8082 200
passed 'one service down did not take the other with it'
