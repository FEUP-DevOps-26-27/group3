import { ProblemException } from '@app/common';

export const Problems = {
  reservationNotHeld: (detail: string) =>
    new ProblemException({
      type: '/problems/reservation-not-held',
      title: 'The reservation is no longer held',
      status: 409,
      detail,
    }),
  reservationAlreadyPaid: () =>
    new ProblemException({
      type: '/problems/reservation-already-paid',
      title: 'The reservation already has a payment',
      status: 409,
      detail:
        'A payment for this reservation is already authorised or captured',
    }),
  chargeAlreadyPaid: () =>
    new ProblemException({
      type: '/problems/charge-already-paid',
      title: 'The venue charge is already paid',
      status: 409,
    }),
  chargeCancelled: () =>
    new ProblemException({
      type: '/problems/charge-cancelled',
      title: 'The venue charge was cancelled',
      status: 409,
      detail: 'The booking was cancelled before the charge was paid',
    }),
  chargeExpired: () =>
    new ProblemException({
      type: '/problems/charge-expired',
      title: 'The venue charge has expired',
      status: 409,
      detail: "The booking's last day passed before the charge was paid",
    }),
  paymentDeclined: (detail?: string) =>
    new ProblemException({
      type: '/problems/payment-declined',
      title: 'The payment was declined',
      status: 402,
      detail,
    }),
  unknownReservation: (reservationId: string) =>
    new ProblemException({
      type: '/problems/unknown-reservation',
      title: 'Unknown reservation',
      status: 422,
      detail: `Billing does not know reservation ${reservationId} (yet); retry in a moment`,
    }),
};
