// Runs every user story of Ticketing and Billing against the local stack and
// checks each answer: purchase (reserve, pay, idempotency, tickets), cancel,
// returns with the 48 h rule, refunds and credit notes, invoices (JSON and
// PDF), venue charges, and 401/403 per role.
//
//   npm run local:test                  run the checks once
//   npm run local:test -- --traffic 300 then 300 rounds of mixed traffic,
//                                       for the Grafana dashboard
//
// Needs `npm run local:up` and `npm run local:seed` first.

import { randomUUID } from 'node:crypto';
import {
  BILLING_URL,
  call,
  sleep,
  TICKETING_URL,
  tokenFor,
  waitFor,
  type ApiResponse,
  type Persona,
} from './lib.mts';

const T = TICKETING_URL;
const B = BILLING_URL;
const BILLING = {
  name: 'Local Tester',
  taxNumber: '123456789',
  address: 'Rua do Teste 1, 4200-465 Porto',
};

let passed = 0;
const failures: string[] = [];

/** Records one check: the answer's status must be the one expected. */
function expect(
  label: string,
  response: ApiResponse,
  status: number,
  extra?: (body: any) => string | undefined,
): void {
  const problem =
    response.status !== status
      ? `got ${response.status}${response.body?.type ? ` ${response.body.type}` : ''}`
      : extra?.(response.body);
  if (problem) {
    failures.push(`${label}: ${problem}`);
    console.log(`  FAIL ${String(status).padEnd(4)}${label} (${problem})`);
  } else {
    passed += 1;
    console.log(`  ok   ${String(status).padEnd(4)}${label}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

async function ticketTypeId(eventId: string, name: string): Promise<string> {
  const { body } = await call(
    'GET',
    `${T}/ticketing/events/${eventId}/availability`,
    { as: 'client' },
  );
  const type = body.ticketTypes?.find((t: { name: string }) => t.name === name);
  if (!type) {
    throw new Error(
      `No "${name}" tickets for ${eventId}. Run: npm run local:seed`,
    );
  }
  return type.ticketTypeId;
}

function reserve(
  as: Persona,
  eventId: string,
  typeId: string,
  quantity = 1,
): Promise<ApiResponse> {
  return call('POST', `${T}/reservations`, {
    as,
    body: { eventId, items: [{ ticketTypeId: typeId, quantity }] },
  });
}

/**
 * Pays a reservation. Billing learns of a new reservation from Ticketing's
 * message, a moment after it is created: until then it answers 422.
 */
function pay(
  as: Persona,
  reservationId: string,
  key: string | undefined,
  paymentToken = 'tok_visa',
): Promise<ApiResponse> {
  return waitFor(
    () =>
      call('POST', `${B}/payments`, {
        as,
        headers: key ? { 'Idempotency-Key': key } : {},
        body: { reservationId, paymentToken, billingDetails: BILLING },
      }),
    (r) => r.status !== 422,
  );
}

/** Waits for the saga: payment captured, tickets issued. */
function confirmed(as: Persona, reservationId: string): Promise<ApiResponse> {
  return waitFor(
    () => call('GET', `${T}/reservations/${reservationId}`, { as }),
    (r) => r.body?.status === 'CONFIRMED',
  );
}

/** Reserves, pays and waits for the tickets; gives their ids. */
async function buy(
  as: Persona,
  eventId: string,
  typeId: string,
  quantity = 1,
): Promise<string[]> {
  const reservation = await reserve(as, eventId, typeId, quantity);
  if (reservation.status !== 201) {
    throw new Error(`Reservation for ${eventId}: ${reservation.status}`);
  }
  const id = reservation.body.reservationId;
  await pay(as, id, randomUUID());
  const done = await confirmed(as, id);
  return done.body.ticketIds ?? [];
}

async function security(): Promise<void> {
  section('Security: no token, bad tokens, roles');
  const me = `${T}/tickets/me`;
  expect('no token', await call('GET', me), 401);
  expect(
    'expired token',
    await call('GET', me, { token: await tokenFor('client', { ttl: -60 }) }),
    401,
  );
  expect(
    'token signed with an unknown key',
    await call('GET', me, {
      token: await tokenFor('client', { untrusted: true }),
    }),
    401,
  );
  expect('malformed token', await call('GET', me, { token: 'not-a-jwt' }), 401);
  expect(
    'X-User-Id/X-User-Roles headers without a token',
    await call('GET', me, {
      headers: { 'X-User-Id': 'local-admin-1', 'X-User-Roles': 'admin' },
    }),
    401,
  );
  expect('client token', await call('GET', me, { as: 'client' }), 200);

  const sales = `${T}/ticketing/events/evt-local-concert/sales`;
  expect('sales as client', await call('GET', sales, { as: 'client' }), 403);
  expect(
    'sales as owner promoter',
    await call('GET', sales, { as: 'promoter' }),
    200,
  );
  expect(
    'sales as another promoter',
    await call('GET', sales, { as: 'promoter2' }),
    403,
  );
  expect('sales as admin', await call('GET', sales, { as: 'admin' }), 403);
  expect(
    'set ticket types as client',
    await call('PUT', `${T}/ticketing/events/evt-local-concert/ticket-types`, {
      as: 'client',
      body: { ticketTypes: [{ name: 'Free', price: '0.00', quantity: 1 }] },
    }),
    403,
  );

  const charges = `${B}/venue-charges?pageSize=100`;
  expect(
    'venue charges as client',
    await call('GET', charges, { as: 'client' }),
    403,
  );
  expect(
    'venue charges as promoter: only their own',
    await call('GET', charges, { as: 'promoter' }),
    200,
    (body) =>
      body.items.some(
        (c: { eventId: string }) => c.eventId === 'evt-local-other',
      )
        ? "sees another promoter's charge"
        : undefined,
  );
  expect(
    'venue charges as admin: all',
    await call('GET', charges, { as: 'admin' }),
    200,
    (body) =>
      body.items.some(
        (c: { eventId: string }) => c.eventId === 'evt-local-other',
      )
        ? undefined
        : "misses promoter 2's charge",
  );
}

async function purchase(): Promise<{ ticketIds: string[]; paymentId: string }> {
  section('Buy tickets: reserve, pay (idempotent), tickets');
  const general = await ticketTypeId('evt-local-concert', 'General');
  expect(
    'availability',
    await call('GET', `${T}/ticketing/events/evt-local-concert/availability`, {
      as: 'client',
    }),
    200,
  );

  const reservation = await reserve('client', 'evt-local-concert', general, 2);
  expect('reserve 2 tickets', reservation, 201, (body) =>
    body.status === 'HELD' && body.total === '50.00'
      ? undefined
      : `status ${body.status}, total ${body.total}`,
  );
  const id = reservation.body.reservationId;
  expect(
    "another user's reservation",
    await call('GET', `${T}/reservations/${id}`, { as: 'client2' }),
    403,
  );
  expect(
    'pay without Idempotency-Key',
    await pay('client', id, undefined),
    400,
  );
  expect(
    "pay another user's reservation",
    await pay('client2', id, randomUUID()),
    403,
  );

  const key = randomUUID();
  const first = await pay('client', id, key);
  expect('pay', first, 202);
  expect(
    'pay again, same key: same payment',
    await pay('client', id, key),
    202,
    (body) =>
      body.paymentId === first.body.paymentId ? undefined : 'a second payment',
  );

  const done = await confirmed('client', id);
  expect('reservation confirmed, 2 tickets', done, 200, (body) =>
    body.status === 'CONFIRMED' && body.ticketIds.length === 2
      ? undefined
      : `status ${body.status}`,
  );
  expect('pay again, new key', await pay('client', id, randomUUID()), 409);

  const ticketIds: string[] = done.body.ticketIds ?? [];
  expect(
    'my tickets',
    await call(
      'GET',
      `${T}/tickets/me?eventId=evt-local-concert&pageSize=100`,
      {
        as: 'client',
      },
    ),
    200,
    (body) =>
      ticketIds.every((t) =>
        body.items.some((i: { ticketId: string }) => i.ticketId === t),
      )
        ? undefined
        : 'new tickets missing',
  );
  expect(
    'one ticket',
    await call('GET', `${T}/tickets/${ticketIds[0]}`, { as: 'client' }),
    200,
  );
  expect(
    "another user's ticket",
    await call('GET', `${T}/tickets/${ticketIds[0]}`, { as: 'client2' }),
    403,
  );
  return { ticketIds, paymentId: first.body.paymentId };
}

async function declineAndCancel(): Promise<void> {
  section('Declined card, cancel, sales not open');
  const vip = await ticketTypeId('evt-local-concert', 'VIP');
  const reservation = await reserve('client', 'evt-local-concert', vip);
  const id = reservation.body.reservationId;
  expect(
    'card declined (token tok_decline...)',
    await pay('client', id, randomUUID(), 'tok_decline_insufficient_funds'),
    402,
  );
  expect(
    'cancel the reservation',
    await call('DELETE', `${T}/reservations/${id}`, { as: 'client' }),
    204,
  );
  expect(
    'cancel it again',
    await call('DELETE', `${T}/reservations/${id}`, { as: 'client' }),
    409,
  );
  expect(
    'reserve with no ticket types set',
    await call('POST', `${T}/reservations`, {
      as: 'client',
      body: {
        eventId: 'evt-local-unopened',
        items: [{ ticketTypeId: randomUUID(), quantity: 1 }],
      },
    }),
    409,
  );
  expect(
    'reserve for an unknown event',
    await call('POST', `${T}/reservations`, {
      as: 'client',
      body: {
        eventId: 'evt-does-not-exist',
        items: [{ ticketTypeId: randomUUID(), quantity: 1 }],
      },
    }),
    422,
  );
  expect(
    'reserve with an invalid body',
    await call('POST', `${T}/reservations`, {
      as: 'client',
      body: { eventId: 'evt-local-concert', items: [] },
    }),
    400,
  );
}

async function returns(ticketIds: string[], paymentId: string): Promise<void> {
  section('Return tickets: 48 h rule, refund, credit note');
  const creditNotes = () =>
    call('GET', `${B}/invoices/me?type=credit-note&pageSize=100`, {
      as: 'client',
    });
  const before = (await creditNotes()).body.total ?? 0;

  expect(
    'return a ticket (event in 30 days)',
    await call('POST', `${T}/tickets/${ticketIds[0]}/return`, { as: 'client' }),
    202,
    (body) =>
      body.status === 'RETURNED' ? undefined : `status ${body.status}`,
  );
  expect(
    'return it again',
    await call('POST', `${T}/tickets/${ticketIds[0]}/return`, { as: 'client' }),
    409,
  );
  expect(
    "return another user's ticket",
    await call('POST', `${T}/tickets/${ticketIds[1]}/return`, {
      as: 'client2',
    }),
    403,
  );

  const [tomorrow] = await buy(
    'client',
    'evt-local-tomorrow',
    await ticketTypeId('evt-local-tomorrow', 'General'),
  );
  expect(
    'return a ticket less than 48 h before the event',
    await call('POST', `${T}/tickets/${tomorrow}/return`, { as: 'client' }),
    409,
    (body) =>
      body.type?.endsWith('/refund-window-closed')
        ? undefined
        : `type ${body.type}`,
  );
  const [postponed] = await buy(
    'client',
    'evt-local-postponed',
    await ticketTypeId('evt-local-postponed', 'Stalls'),
  );
  expect(
    'same, but the event was postponed (14-day window)',
    await call('POST', `${T}/tickets/${postponed}/return`, { as: 'client' }),
    202,
  );

  const after = await waitFor(creditNotes, (r) => r.body.total >= before + 2);
  expect('refunds: 2 new credit notes', after, 200, (body) =>
    body.total >= before + 2 ? undefined : `${body.total - before} new`,
  );
  expect(
    'payment shows the amount refunded',
    await call('GET', `${B}/payments/${paymentId}`, { as: 'client' }),
    200,
    (body) =>
      body.amountRefunded === '25.00'
        ? undefined
        : `refunded ${body.amountRefunded}`,
  );
}

async function invoices(): Promise<void> {
  section('Invoices');
  const list = await call(
    'GET',
    `${B}/invoices/me?purpose=tickets&pageSize=100`,
    {
      as: 'client',
    },
  );
  expect('my invoices', list, 200, (body) =>
    body.total > 0 ? undefined : 'no invoices',
  );
  const invoiceId = list.body.items?.[0]?.invoiceId;
  expect(
    'an invoice as JSON',
    await call('GET', `${B}/invoices/${invoiceId}`, { as: 'client' }),
    200,
  );
  expect(
    'an invoice as PDF',
    await call('GET', `${B}/invoices/${invoiceId}`, {
      as: 'client',
      headers: { Accept: 'application/pdf' },
    }),
    200,
    (body) =>
      Buffer.isBuffer(body) && body.subarray(0, 4).toString() === '%PDF'
        ? undefined
        : 'not a PDF',
  );
  expect(
    "another user's invoice",
    await call('GET', `${B}/invoices/${invoiceId}`, { as: 'client2' }),
    403,
  );
}

async function venueCharges(): Promise<void> {
  section('Venue charges (promoter pays the place)');
  const list = await call(
    'GET',
    `${B}/venue-charges?eventId=evt-local-concert`,
    {
      as: 'promoter',
    },
  );
  const charge = list.body.items?.[0];
  if (!charge) {
    failures.push(
      'venue charge of evt-local-concert missing: run npm run local:seed',
    );
    return;
  }
  const url = `${B}/venue-charges/${charge.chargeId}/payments`;
  const body = { paymentToken: 'tok_visa', billingDetails: BILLING };
  expect(
    'pay as another promoter',
    await call('POST', url, {
      as: 'promoter2',
      headers: { 'Idempotency-Key': randomUUID() },
      body,
    }),
    403,
  );
  expect(
    'pay as admin',
    await call('POST', url, {
      as: 'admin',
      headers: { 'Idempotency-Key': randomUUID() },
      body,
    }),
    403,
  );
  // One key per charge, so running the test again replays the same payment.
  const key = `local-venue-${charge.chargeId}`;
  const first = await call('POST', url, {
    as: 'promoter',
    headers: { 'Idempotency-Key': key },
    body,
  });
  expect('pay as the owner promoter', first, 201);
  expect(
    'pay again, same key: same payment',
    await call('POST', url, {
      as: 'promoter',
      headers: { 'Idempotency-Key': key },
      body,
    }),
    201,
    (again) =>
      again.paymentId === first.body.paymentId ? undefined : 'a second payment',
  );
  expect(
    'charge is PAID',
    await call('GET', `${B}/venue-charges?eventId=evt-local-concert`, {
      as: 'promoter',
    }),
    200,
    (page) =>
      page.items[0]?.status === 'PAID'
        ? undefined
        : `status ${page.items[0]?.status}`,
  );
  expect(
    'venue rental invoice',
    await call('GET', `${B}/invoices/me?purpose=venue-rental`, {
      as: 'promoter',
    }),
    200,
    (page) => (page.total > 0 ? undefined : 'no invoice'),
  );
}

/** Mixed requests, mostly 2xx with some 4xx, to fill the dashboard. */
async function traffic(rounds: number): Promise<void> {
  section(`Traffic: ${rounds} rounds (Ctrl+C to stop)`);
  const general = await ticketTypeId('evt-local-concert', 'General');
  const counts = new Map<number, number>();
  const count = (r: ApiResponse) =>
    counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  for (let round = 1; round <= rounds; round += 1) {
    const buyer: Persona = round % 2 ? 'client' : 'client2';
    count(
      await call(
        'GET',
        `${T}/ticketing/events/evt-local-concert/availability`,
        { as: buyer },
      ),
    );
    count(await call('GET', `${T}/tickets/me`, { as: buyer }));
    count(await call('GET', `${B}/invoices/me`, { as: buyer }));
    count(await call('GET', `${B}/venue-charges`, { as: 'admin' }));
    const reservation = await reserve(buyer, 'evt-local-concert', general);
    count(reservation);
    const id = reservation.body.reservationId;
    if (id && round % 5 === 0) {
      count(await pay(buyer, id, randomUUID()));
    } else if (id) {
      count(await call('DELETE', `${T}/reservations/${id}`, { as: buyer }));
    }
    if (round % 4 === 0) count(await call('GET', `${T}/tickets/me`));
    if (round % 25 === 0) {
      const summary = [...counts].map(([s, n]) => `${s}: ${n}`).join(', ');
      console.log(`  round ${round}: ${summary}`);
    }
    await sleep(100);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const trafficIndex = args.indexOf('--traffic');
  await security();
  const { ticketIds, paymentId } = await purchase();
  await declineAndCancel();
  await returns(ticketIds, paymentId);
  await invoices();
  await venueCharges();

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  for (const failure of failures) console.log(`  - ${failure}`);
  if (trafficIndex >= 0) {
    await traffic(Number(args[trafficIndex + 1] ?? 200));
  }
  process.exitCode = failures.length > 0 ? 1 : 0;
}

main().catch((err: Error) => {
  console.error(`\nStopped: ${err.message}`);
  process.exit(1);
});
