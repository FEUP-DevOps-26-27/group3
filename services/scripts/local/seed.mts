// Fills the local stack with example data, as if Groups 2 and 5 were there.
//
// Group 2 (Events) and Group 5 (Places) talk to us through the broker, so
// the seed does what they would: it publishes their messages (EventPublished,
// EventPostponed, BookingConfirmed) on the local RabbitMQ. Our services read
// them with their real handlers, exactly as in production. The ticket types
// are then set through our own API, as the promoter would.
//
//   npm run local:seed
//
// Safe to run again: every message and request is idempotent.

import { randomUUID } from 'node:crypto';
import {
  BILLING_URL,
  call,
  RABBITMQ_API_URL,
  readDotEnv,
  TICKETING_URL,
  waitFor,
  type Persona,
} from './lib.mts';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const now = Date.now();
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
const day = (offsetMs: number) => iso(offsetMs).slice(0, 10);

interface SeedEvent {
  eventId: string;
  owner: Persona;
  promoterId: string;
  title: string;
  startsIn: number;
  placeId: string;
  maxTickets: number;
  ticketTypes: { name: string; price: string; quantity: number }[];
  /** Postponed by Group 2 after publishing: opens the 14-day refund window */
  postponeTo?: number;
}

export const EVENTS: SeedEvent[] = [
  {
    eventId: 'evt-local-concert',
    owner: 'promoter',
    promoterId: 'local-promoter-1',
    title: 'Local Rock Night',
    startsIn: 30 * DAY,
    placeId: 'plc-local-arena',
    maxTickets: 500,
    ticketTypes: [
      { name: 'General', price: '25.00', quantity: 400 },
      { name: 'VIP', price: '80.00', quantity: 50 },
    ],
  },
  {
    // Starts in 24 h: inside the 48 h limit, so its tickets can't be returned.
    eventId: 'evt-local-tomorrow',
    owner: 'promoter',
    promoterId: 'local-promoter-1',
    title: 'Tomorrow Jazz Session',
    startsIn: 24 * HOUR,
    placeId: 'plc-local-club',
    maxTickets: 100,
    ticketTypes: [{ name: 'General', price: '15.00', quantity: 100 }],
  },
  {
    // Also inside 48 h, but postponed: returns allowed for 14 days.
    eventId: 'evt-local-postponed',
    owner: 'promoter',
    promoterId: 'local-promoter-1',
    title: 'Postponed Theatre Play',
    startsIn: 24 * HOUR,
    postponeTo: 36 * HOUR,
    placeId: 'plc-local-theatre',
    maxTickets: 80,
    ticketTypes: [{ name: 'Stalls', price: '20.00', quantity: 80 }],
  },
  {
    // Another promoter's event, to show the 403 for promoter 1.
    eventId: 'evt-local-other',
    owner: 'promoter2',
    promoterId: 'local-promoter-2',
    title: 'Other Promoter Festival',
    startsIn: 60 * DAY,
    placeId: 'plc-local-park',
    maxTickets: 1000,
    ticketTypes: [{ name: 'Day pass', price: '45.00', quantity: 1000 }],
  },
  {
    // No ticket types: sales not open yet.
    eventId: 'evt-local-unopened',
    owner: 'promoter',
    promoterId: 'local-promoter-1',
    title: 'Not On Sale Yet',
    startsIn: 90 * DAY,
    placeId: 'plc-local-arena',
    maxTickets: 300,
    ticketTypes: [],
  },
];

/** Group 5's bookings of a place, which Billing turns into venue charges. */
export const BOOKINGS = [
  {
    bookingId: 'bkg-local-1',
    eventId: 'evt-local-concert',
    promoterId: 'local-promoter-1',
    lastDay: day(30 * DAY),
    amount: '1500.00',
  },
  {
    bookingId: 'bkg-local-2',
    eventId: 'evt-local-tomorrow',
    promoterId: 'local-promoter-1',
    lastDay: day(DAY),
    amount: '300.00',
  },
  {
    bookingId: 'bkg-local-3',
    eventId: 'evt-local-other',
    promoterId: 'local-promoter-2',
    lastDay: day(60 * DAY),
    amount: '900.00',
  },
];

const env = readDotEnv();
const rabbitAuth =
  'Basic ' +
  Buffer.from(`dcn_admin:${env.RABBITMQ_ADMIN_PASSWORD}`).toString('base64');

/**
 * Publishes a message in the shared envelope, through RabbitMQ's HTTP API
 * (the management plugin), as the admin user of the local broker.
 */
async function publish(
  exchange: string,
  type: string,
  payload: object,
): Promise<void> {
  const messageId = randomUUID();
  const envelope = {
    messageId,
    type,
    occurredAt: new Date().toISOString(),
    schemaVersion: 1,
    payload,
  };
  const response = await fetch(
    `${RABBITMQ_API_URL}/api/exchanges/%2F/${encodeURIComponent(exchange)}/publish`,
    {
      method: 'POST',
      headers: {
        Authorization: rabbitAuth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        routing_key: type,
        payload: JSON.stringify(envelope),
        payload_encoding: 'string',
        properties: {
          content_type: 'application/json',
          delivery_mode: 2,
          message_id: messageId,
        },
      }),
    },
  );
  if (!response.ok) {
    throw new Error(`RabbitMQ refused ${type}: ${response.status}`);
  }
  const { routed } = (await response.json()) as { routed: boolean };
  if (!routed) {
    throw new Error(
      `No queue took ${type} on ${exchange}: are both services up? Try: npm run local:up`,
    );
  }
}

async function eventKnown(eventId: string): Promise<boolean> {
  const { status } = await call(
    'GET',
    `${TICKETING_URL}/ticketing/events/${eventId}/availability`,
    { as: 'client' },
  );
  return status === 200;
}

async function seedEvent(event: SeedEvent): Promise<void> {
  const endsIn = (event.postponeTo ?? event.startsIn) + 3 * HOUR;
  await publish('events', 'EventPublished', {
    eventId: event.eventId,
    promoterId: event.promoterId,
    title: event.title,
    startDateTime: iso(event.startsIn),
    endDateTime: iso(event.startsIn + 3 * HOUR),
    placeId: event.placeId,
    maxTickets: event.maxTickets,
  });
  if (!(await waitFor(() => eventKnown(event.eventId), Boolean))) {
    throw new Error(`Ticketing did not store ${event.eventId}`);
  }

  if (event.postponeTo !== undefined) {
    await publish('events', 'EventPostponed', {
      eventId: event.eventId,
      newStartDateTime: iso(event.postponeTo),
      newEndDateTime: iso(endsIn),
    });
  }

  if (event.ticketTypes.length > 0) {
    const { status, body } = await call(
      'PUT',
      `${TICKETING_URL}/ticketing/events/${event.eventId}/ticket-types`,
      { as: event.owner, body: { ticketTypes: event.ticketTypes } },
    );
    if (status !== 200) {
      throw new Error(
        `Ticket types of ${event.eventId}: ${status} ${JSON.stringify(body)}`,
      );
    }
  }
}

async function main(): Promise<void> {
  console.log('Events (as Group 2 would publish them):');
  for (const event of EVENTS) {
    await seedEvent(event);
    const types = event.ticketTypes
      .map((t) => `${t.name} ${t.price}`)
      .join(', ');
    console.log(
      `  ${event.eventId.padEnd(22)} ${types || '(no ticket types)'}`,
    );
  }

  console.log('Venue bookings (as Group 5 would publish them):');
  for (const booking of BOOKINGS) {
    await publish('places', 'BookingConfirmed', booking);
  }
  const charges = await waitFor(
    () =>
      call('GET', `${BILLING_URL}/venue-charges?pageSize=100`, {
        as: 'admin',
      }),
    (r) =>
      r.status === 200 &&
      BOOKINGS.every((b) =>
        r.body.items.some(
          (c: { bookingId: string }) => c.bookingId === b.bookingId,
        ),
      ),
  );
  if (charges.status !== 200) {
    throw new Error(`Venue charges: ${charges.status}`);
  }
  for (const booking of BOOKINGS) {
    const charge = charges.body.items.find(
      (c: { bookingId: string }) => c.bookingId === booking.bookingId,
    );
    console.log(
      `  ${booking.bookingId.padEnd(12)} ${booking.promoterId}  ${charge?.status ?? 'missing'} ${charge?.amountDue ?? ''}`,
    );
  }
  console.log('Done. Try: npm run local:test');
}

main().catch((err: Error) => {
  console.error(`Seed failed: ${err.message}`);
  process.exit(1);
});
