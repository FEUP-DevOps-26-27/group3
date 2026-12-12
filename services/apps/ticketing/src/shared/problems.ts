import { ProblemException } from '@app/common';

export const Problems = {
  notEnoughTickets: (detail?: string) =>
    new ProblemException({
      type: '/problems/not-enough-tickets',
      title: 'Not enough tickets available',
      status: 409,
      detail,
    }),
  salesNotOpen: (detail?: string) =>
    new ProblemException({
      type: '/problems/sales-not-open',
      title: 'Tickets for this event are not on sale',
      status: 409,
      detail,
    }),
  reservationNotHeld: (status: string) =>
    new ProblemException({
      type: '/problems/reservation-not-held',
      title: 'The reservation is no longer held',
      status: 409,
      detail: `The reservation is ${status}`,
    }),
  ticketNotValid: (status: string) =>
    new ProblemException({
      type: '/problems/ticket-not-valid',
      title: 'The ticket is not valid',
      status: 409,
      detail: `The ticket is ${status}`,
    }),
  refundWindowClosed: () =>
    new ProblemException({
      type: '/problems/refund-window-closed',
      title: 'Too late to return the ticket',
      status: 409,
      detail: 'Tickets can be returned up to 48 hours before the event starts',
    }),
  overMaxTickets: (total: number, max: number) =>
    new ProblemException({
      type: '/problems/over-max-tickets',
      title: "The ticket types exceed the event's maximum number of tickets",
      status: 409,
      detail: `The quantities add up to ${total}, above the maximum of ${max}`,
    }),
  ticketTypeInUse: (detail: string) =>
    new ProblemException({
      type: '/problems/ticket-type-in-use',
      title: 'The ticket type has tickets sold or held',
      status: 409,
      detail,
    }),
  unknownEvent: (eventId: string) =>
    new ProblemException({
      type: '/problems/unknown-event',
      title: 'Unknown event',
      status: 422,
      detail: `There is no published event ${eventId}`,
    }),
};
