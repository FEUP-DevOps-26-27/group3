import { z } from 'zod';
import { InvalidMessageError } from './messages';

export const MessageTypes = {
  ReservationCreated: 'ReservationCreated',
  ReservationExpired: 'ReservationExpired',
  ReservationCancelled: 'ReservationCancelled',
  TicketsIssued: 'TicketsIssued',
  TicketsCancelled: 'TicketsCancelled',
  IssueRefused: 'IssueRefused',
  PaymentAuthorised: 'PaymentAuthorised',
  PaymentCaptured: 'PaymentCaptured',
  AuthorisationReleased: 'AuthorisationReleased',
  RefundCompleted: 'RefundCompleted',
  VenueChargeCreated: 'VenueChargeCreated',
  VenueChargePaid: 'VenueChargePaid',
  EventPublished: 'EventPublished',
  EventPostponed: 'EventPostponed',
  EventPlaceChanged: 'EventPlaceChanged',
  EventUpdated: 'EventUpdated',
  EventCancelled: 'EventCancelled',
  EventCompleted: 'EventCompleted',
  BookingConfirmed: 'BookingConfirmed',
  BookingCancelled: 'BookingCancelled',
} as const;

export interface ReservationCreated {
  reservationId: string;
  holderUserId: string;
  total: string;
  expiresAt: string;
}

export interface ReservationEnded {
  reservationId: string;
}

export interface TicketsIssued {
  reservationId: string;
  eventId: string;
  holderUserId: string;
  tickets: { ticketId: string; ticketTypeId: string; price: string }[];
}

export type TicketsCancelledReason = 'RETURNED' | 'EVENT_CANCELLED';

export interface TicketsCancelled {
  eventId: string;
  holderUserId: string;
  reason: TicketsCancelledReason;
  tickets: { ticketId: string; reservationId: string; price: string }[];
}

export interface IssueRefused {
  paymentId: string;
  reservationId: string;
}

export interface PaymentAuthorised {
  paymentId: string;
  reservationId: string;
  amount: string;
}

export interface PaymentSettled {
  paymentId: string;
  userId: string;
  amount: string;
}

export interface RefundCompleted extends PaymentSettled {
  ticketId: string;
}

export interface VenueChargeCreated {
  chargeId: string;
  bookingId: string;
  eventId: string;
  promoterId: string;
  amountDue: string;
}

export interface VenueChargePaid {
  chargeId: string;
  bookingId: string;
  eventId: string;
  promoterId: string;
}

export interface EventPublished {
  eventId: string;
  promoterId: string;
  title: string;
  startDateTime: string;
  endDateTime: string;
  placeId: string;
  maxTickets: number;
}

export interface EventPostponed {
  eventId: string;
  newStartDateTime: string;
  newEndDateTime: string;
}

export interface EventPlaceChanged {
  eventId: string;
  newPlaceId: string;
  placeName?: string;
  city?: string;
  maxTickets: number;
}

export interface EventUpdated {
  eventId: string;
  title?: string;
  maxTickets?: number;
}

export interface EventEnded {
  eventId: string;
}

export interface BookingConfirmed {
  bookingId: string;
  eventId: string;
  promoterId: string;
  venueManagerId: string;
  lastDay: string;
  amount: string;
  replacesBookingId?: string;
}

export interface BookingCancelled {
  bookingId: string;
}

export function parsePayload<T extends z.ZodType>(
  schema: T,
  payload: unknown,
): z.output<T> {
  const result = schema.safeParse(payload);
  // A malformed payload can never succeed, so it is dead-lettered instead of
  // retried.
  if (!result.success) {
    throw new InvalidMessageError(
      `Invalid payload: ${result.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  return result.data;
}
