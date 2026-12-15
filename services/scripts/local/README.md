# Local test mode (without the other groups)

Runs both services with everything they need from Groups 2, 4 and 5 stood
in locally, so every endpoint can be tried on one machine. Only Docker and
Node.js 24 are needed (no `npm install`). Run the commands from `services/`.

```bash
npm run env:init      # once
npm run local:up      # the stack + a local stand-in for Group 4's gateway
npm run local:seed    # example events, ticket types and venue bookings
npm run local:test    # checks every user story, prints ok/FAIL per request
npm run local:test -- --traffic 300   # then mixed traffic for Grafana
```

- **Tokens (Group 4).** `docker-compose.local.yml` adds `local-gateway`
  (`gateway.mts`, port 8080). It makes an RS256 key pair at
  start, publishes the public key at `/.well-known/jwks.json` and signs tokens
  like Group 4's (`aud` `dcn-event-platform`, `roles` comma-separated). Both
  services point `GATEWAY_URL` at it; their token check is the same code as
  in production. `npm run local:token -- promoter` prints a token for one of
  the test users: `client`, `client2`, `promoter`, `promoter2`, `admin`
  (`--ttl -60` gives an expired one, `--untrusted` one signed with an
  unknown key). Use it as `Authorization: Bearer <token>`, e.g. in Swagger UI
  at <http://localhost:8081/docs> and <http://localhost:8082/docs>.
- **Events and places (Groups 2 and 5).** Their HTTP APIs stay off
  (`EVENTS_URL` and `PLACES_URL` empty). `npm run local:seed` publishes the
  messages they would send (`EventPublished`, `EventPostponed`,
  `BookingConfirmed`) on the local RabbitMQ, and sets the ticket types
  through our API as the promoter. Events: `evt-local-concert` (in 30 days),
  `evt-local-tomorrow` (in 24 h: no returns), `evt-local-postponed` (in 36 h
  but postponed: returns allowed), `evt-local-other` (promoter 2) and
  `evt-local-unopened` (no ticket types).
- **Payments.** The fake provider approves every card token except those
  starting with `tok_decline`.

`npm run local:down` stops it; `npm run local:reset` also deletes the data.
The local gateway signs a token for anyone who asks: it exists only in
`docker-compose.local.yml`, never in the production compose.
