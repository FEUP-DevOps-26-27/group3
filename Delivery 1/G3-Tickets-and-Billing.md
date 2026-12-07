# Tickets and Billing

**Group 3 - the Tickets and Billing subsystem of the Event Management system**

Devops and Cloud Computing - DCN Delivery 1 - 18 November 2026

**Members**

- António Fernandes - up202510620
- Diogo Silva - up202500542
- Eduardo Miranda - up202210537
- Eduardo Pio - up202510622
- Pedro Costa - up202216180
 
**Problem:** The Event Management system lets promoters organize events at venues and let users buy tickets for them. It is built as microservices by five groups. Group 3 builds the part that sells tickets and handles money: attendees reserve and pay for tickets, return them and get refunds; promoters see their sales and pay for the venues they book. Sales must never exceed an event's capacity, nobody may be charged twice or charged without receiving tickets, and every payment, invoice and refund must be recorded for audit.

---

## Contents

1. Application requirements
2. System Operations
3. Services
4. Service APIs and collaborations
5. Open points and limitations

References

---

## How this report is organised
 
Sections 1 to 4 match the four stages in the delivery brief, which are also the steps of Richardson's method for designing a microservice architecture (Richardson 2018, ch. 2). We start with what users and the other groups need from us, turn those needs into operations, decide how many services implement them, and finally define how those services talk to each other and to the rest of the system. Whenever we had to choose between alternatives, the choice is explained next to the part of the design it affects.
 
Our subsystem only works together with the other four: Reviews (G1), Promoters and Events (G2), Users, Gateway and message broker (G4) and Places (G5). Where we depend on a decision of theirs, we say where it comes from: their presentations of 11 November, the delivery reports of Groups 2 and 5, or the answers they sent us while the reports were being written.
 
---
 
## Glossary
 
Some words, such as "reservation" or "charge", could mean several things. In this report they always mean the following.
 
| Term | Meaning |
|---|---|
| Event | Something a promoter organises, with one start and end date and one venue (G2). A show repeated on several dates is several events. |
| Maximum number of tickets | The most tickets that may be sold for an event (`maxTickets`). The promoter sets it in G2, which keeps it at or below the venue's capacity. |
| Ticket type | A category of ticket for an event, with a name, a price and a quantity (e.g. "General", 25.00 EUR, 1000). Defined by the promoter in Ticketing, within the event's maximum number of tickets. |
| Reservation | A temporary hold on a number of tickets of one event, for 10 minutes, while the attendee pays. |
| Ticket | The right of one attendee to attend one event, with a ticket type and the price paid. |
| Attendee | A user who buys tickets. Any signed-in user can be an attendee. |
| Promoter | A user with the `promoter` role who organises events and books venues for them. |
| Booking | A venue reserved for an event over one or more days (G5). Places prices it by multiplying the days by the venue's daily rate. |
| Venue charge | What a promoter owes Group 3 for a booking. |
| Authorisation | A hold on an amount on the customer's card, made by the payment provider, without moving the money. |
| Capture | The step that takes an authorised amount. An authorisation that is released instead is never charged. |
| Invoice / credit note | A billing document for a sale / for a refund. A credit note refers to the invoice it corrects. Neither is ever changed after it is issued. |
| Refund | Money returned to an attendee for a returned or cancelled ticket. |
| Rebooking | A booking that replaces another booking of the same event, when the event is postponed or moved to another venue. Places cancels the old booking and confirms the new one in a single step. |
 
---
 
# 1. Application requirements
 
## 1.1 Problem and scope
 
The first page states the problem in one paragraph. Here we draw its boundaries. Several items in the "Out of scope" column were deliberate decisions of the group, taken to keep the first delivery focused: a repeated show is published as several events instead of one event with sessions, tickets are not checked at the entrance, and promoters are not refunded for venue bookings. Each of them is reflected in the requirements and operations that follow.
 
| In scope | Out of scope |
|---|---|
| Availability, reservations, payment, tickets | Validating tickets at the venue entrance |
| Returns and refunds to attendees | Events with several sessions (dates); a repeated show is several events |
| Ticket types and prices, set by the promoter for each event | Setting the maximum number of tickets (the promoter does it in G2) |
| Effects of postponement, change of venue, cancellation and end of an event on tickets | Taxes (VAT) on invoices |
| Promoters' sales figures | Seat selection |
| Charging promoters for venue bookings | Refunds to promoters for venue bookings |
| Invoices and credit notes | Payouts: paying venue managers the booking amount, and promoters their ticket revenue |
| | Notifying users (tickets issued, refunds, postponements): no group covers it yet |
 
## 1.2 Actors
 
People use the subsystem in two roles, always through the Gateway:
 
- **Attendee** — checks availability, reserves and pays for tickets, sees their tickets and invoices, returns tickets and gets refunds.
- **Promoter** — follows the ticket sales of their own events, and pays for the venues they book.

Five other systems exchange data with us:
 
| System | Our relationship with it |
|---|---|
| Events (G2) | Our main source: it decides when an event goes on sale, is postponed, moves to another venue, is cancelled or is over, and how many tickets may be sold. In return, it learns from us when a venue has been paid and how many tickets are sold. |
| Places (G5) | Tells us about venue bookings and their cost, which we charge to the promoter, and gives us the venue's name and address for the tickets. |
| Users, Gateway and broker (G4) | Delivers every user request to us with the user's identity, and carries all our messages. |
| Reviews (G1) | Could use our ticket messages to restrict reviews to ticket holders (our proposal). |
| Payment provider (external) | Holds, takes, releases and returns card payments on our behalf. |
 
## 1.3 User stories
 
We wrote the stories in the usual "As a …, I want …, so that …" form and, where the behaviour is not obvious, added Given / When / Then scenarios, mostly for the failure cases, which is where the interesting design decisions are. The numbers under each story point to section 1.4. Dates and amounts are only illustrative.
 
**US-1 See availability.** As an attendee, I want to see how many tickets of each type are left for an event, so that I know what I can buy.
 
- *Scenario: held tickets are not available.* Given an event with 1000 General tickets, 688 sold and 0 returned, and an active reservation holding 2 — when an attendee asks for availability — then 310 General tickets are shown as available.

Requirements: FR-1, FR-2.
 
**US-2 Reserve tickets.** As an attendee, I want to hold tickets while I pay, so that nobody else takes them in the meantime.
 
- *Scenario: enough tickets.* Given an event with 3 General tickets available — when an attendee reserves 2 — then a reservation is created, held for 10 minutes, with a total of 50.00 EUR, and 1 ticket remains available.
- *Scenario: not enough tickets.* Given 1 General ticket available — when an attendee reserves 2 — then the request is refused and nothing is held.
- *Scenario: two attendees, one ticket.* Given 1 General ticket available — when two attendees reserve it at the same moment — then exactly one reservation succeeds.
- *Scenario: the hold expires.* Given a reservation created at 18:04 — when 18:14 passes without payment — then the reservation expires and its tickets are available again.

Requirements: FR-3 to FR-7.
 
**US-3 Pay and receive tickets.** As an attendee, I want to pay for my reservation and receive my tickets, so that I can attend the event.
 
- *Scenario: payment succeeds.* Given a held reservation of 2 General tickets — when the attendee pays with a card the provider accepts — then the amount is authorised, 2 tickets are issued, the amount is captured, and an invoice is created.
- *Scenario: the hold expired during payment.* Given a reservation that expires while the provider is authorising the payment — when the authorisation arrives — then no tickets are issued and the authorisation is released: the attendee is never charged.
- *Scenario: the request is sent twice.* Given a payment request that timed out on the attendee's side — when the attendee's app sends the same request again with the same idempotency key — then the second request returns the result of the first, and the attendee is charged once.
- *Scenario: payment declined.* Given a held reservation — when the provider declines the card — then nothing is charged, the reservation stays held until it expires, and the attendee can pay again with another card.

Requirements: FR-8 to FR-13.
 
**US-4 See my tickets.** As an attendee, I want to see my tickets, with the event and the venue's name and address, so that I know where and when to go.

- *Scenario: venue changes after purchase.* Given a ticket showing "Venue A, Street X" — when the promoter moves the event to Venue B — then the ticket shows "Venue B, Street Y" and the new address.

Requirements: FR-14, FR-15.
 
**US-5 Return a ticket and be reimbursed.** As an attendee, I want to return a ticket and get my money back.
 
- *Scenario: in time.* Given a ticket bought for 25.00 EUR for an event starting on 5 December at 21:00 — when the attendee returns it on 1 December — then the ticket is returned, goes back on sale, 25.00 EUR is refunded and a credit note is issued.
- *Scenario: too late.* Given the same ticket — when the attendee returns it on 5 December at 10:00, less than 48 hours before the event — then the return is refused.
- *Scenario: ticket already returned.* Given a ticket already in `RETURNED` state — when the attendee attempts to return it again — then the request is refused with `ticket-not-valid`.
- *Scenario: event already ended.* Given an `EXPIRED` ticket — when the attendee tries to return it — then the request is refused with `ticket-not-valid`.

Requirements: FR-16 to FR-18.
 
**US-6 Event postponed or moved.** As an attendee whose event is postponed or moved to another venue, I want to keep my ticket or get my money back.
 
- *Scenario.* Given a ticket for an event on 5 December — when the promoter postpones the event to 20 December — then the ticket is valid for 20 December, and the attendee may return it for a full refund within 14 days, even if that is less than 48 hours before the new date.
- *Scenario: new venue.* Given a ticket for an event at venue A — when the promoter moves the event to venue B — then the ticket shows venue B's name and address, and the attendee may return it for a full refund within 14 days.
- *Scenario: 14-day window closes.* Given an event postponed on 1 December — when an attendee tries to return a ticket on 20 December, more than 14 days after the postponement — then the standard 48-hour rule applies again and the return is refused if the new date is less than 48 hours away.

Requirements: FR-19.
 
**US-7 Event cancelled.** As an attendee whose event is cancelled, I want my money back without asking.
 
- *Scenario.* Given 688 tickets sold for an event and 2 tickets held by an unpaid reservation — when the event is cancelled — then sales stop, the hold is released, all 688 tickets are cancelled and every attendee is refunded.
- *Scenario: partial returns before cancellation.* Given 688 tickets sold and 50 already returned before cancellation — when the event is cancelled — then only the remaining 638 valid tickets are cancelled and refunded; the 50 already-returned tickets are not refunded a second time.

Requirements: FR-20.
 
**US-8 Event ends.** As the system, when an event ends, I want its tickets to expire, so that they can no longer be returned.

- *Scenario.* Given 500 valid tickets for an event — when `EventCompleted` arrives — then all 500 tickets move to `EXPIRED` and a subsequent return attempt is refused with `ticket-not-valid`.

Requirements: FR-21.
 
**US-9 See my event's sales.** As a promoter, I want to see how many tickets of each type have been sold and returned for my event.

- *Scenario: sales by type.* Given an event with "General" (800 sold, 50 returned, 20 held) and "VIP" (100 sold, 5 returned, 0 held) — when the promoter requests sales — then each type's `sold`, `returned` and `held` counts are returned.
- *Scenario: someone else's event.* Given an event owned by promoter A — when promoter B asks for its sales — then the request is refused.
- *Scenario: Events service queries sales.* Given an event with 800 tickets sold, 50 returned and 20 held — when G2 calls `GET /ticketing/events/{id}/sales` before lowering the maximum — then `taken=770` is returned (800 − 50 + 20); G2 uses it as the floor and refuses a maximum below it.

Requirements: FR-22, FR-31.
 
**US-10 Pay for a venue.** As a promoter, I want to pay for the venue I booked, so that I can publish my event.
 
- *Scenario: a booking creates a charge.* Given a venue at 800.00 EUR per day — when Places confirms a booking for 3 days — then a venue charge of 2400.00 EUR is created for the promoter.
- *Scenario: payment allows publication.* Given a pending venue charge — when the promoter pays it — then the charge is paid, an invoice is issued, and Events is told it may publish the event.
- *Scenario: cancelled before payment.* Given a pending venue charge — when the booking is cancelled — then the charge is cancelled and nothing is owed.
- *Scenario: cancelled after payment.* Given a paid venue charge — when the booking is cancelled, by the promoter or by the venue manager — then nothing is refunded.
- *Scenario: never paid.* Given a pending venue charge for a booking from 6 to 8 June — when 9 June arrives and it is still unpaid — then the charge expires and can no longer be paid.
- *Scenario: rebooking after payment.* Given a paid venue charge of 2400.00 EUR — when the promoter postpones the event and Places replaces the booking with one costing 2600.00 EUR — then the old charge is marked as replaced and the new charge is pending for the difference, 200.00 EUR.
- *Scenario: cheaper rebooking.* Given a paid venue charge of 2400.00 EUR — when Places replaces the booking with one costing 1600.00 EUR — then the new charge is paid at once and the difference of 800.00 EUR is not refunded.

Requirements: FR-23 to FR-28.
 
**US-11 See my invoices.** As an attendee or a promoter, I want to see and download my invoices and credit notes.

- *Scenario: filter by purpose.* Given an attendee with two ticket invoices and one credit note — when they filter by `purpose=tickets` — then only the ticket invoices and their related credit notes appear.
- *Scenario: download as PDF.* Given invoice #42 — when the attendee requests it with `Accept: application/pdf` — then a PDF document is returned.

Requirements: FR-32, FR-33.

**US-12 Set up ticket types.** As a promoter, I want to set the ticket types and prices of my published event, so that its tickets go on sale.

- *Scenario: within the limit.* Given a published event with a maximum of 1200 tickets — when the promoter defines "General" at 25.00 EUR (1000 tickets) and "VIP" at 60.00 EUR (200 tickets) — then both types are saved and sales open.
- *Scenario: over the limit.* Given the same event — when the promoter defines types totalling 1300 tickets — then the request is refused.
- *Scenario: a type already sold.* Given 10 "General" tickets sold — when the promoter changes the price of "General" — then the request is refused; a new type with another price can still be added.
- *Scenario: promoter does not own the event.* Given an event owned by promoter A — when promoter B calls `PUT /ticketing/events/{id}/ticket-types` — then the request is refused with `403`.
- *Scenario: quantity below tickets taken.* Given "General" with 100 sold, 10 returned and 20 held — when the promoter sets its quantity to 100 — then the request is refused because 100 is below the 110 tickets sold and not returned, or held (FR-30).

Requirements: FR-29, FR-30.
 
## 1.4 Requirements
 
The requirements come in two kinds. The functional ones say what the subsystem must do; the non-functional ones say what it must guarantee while doing it, and are the reason for most of the technical choices in section 4.
 
### Functional requirements
 
The stories are refined into the requirements below, grouped by area. Each describes one behaviour, so that one test can check it.
 
**Availability and reservations**
 
| # | Requirement |
|---|---|
| FR-1 | The system shall show, for each ticket type of an event, the number available: its quantity minus tickets sold and not returned, minus tickets held by active reservations. |
| FR-2 | The system shall sell tickets only for events that are published, have at least one ticket type and are not cancelled or ended. |
| FR-3 | The system shall let any signed-in user reserve one or more tickets of one or more types of one event. |
| FR-4 | The system shall refuse a reservation if any requested type has fewer tickets available than requested, and then hold nothing. |
| FR-5 | The system shall never hold or sell more tickets of a type than its quantity, nor more tickets of an event than its current maximum number of tickets, including under concurrent requests. |
| FR-6 | A reservation shall hold its tickets for 10 minutes; after that, if no tickets were issued, it shall expire and its tickets become available. |
| FR-7 | The system shall copy the ticket prices into the reservation when it is created; its total shall not change afterwards. |
 
**Payment and issuing tickets**
 
| # | Requirement |
|---|---|
| FR-8 | The system shall let the owner of a held reservation pay for it with a payment token from the payment provider and their billing details (name, optional tax number, address). |
| FR-9 | The system shall first only authorise the amount, and capture it only after the tickets are issued. |
| FR-10 | The system shall issue the tickets only if the reservation is still held when the authorisation arrives; otherwise it shall release the authorisation. |
| FR-11 | The system shall treat two payment requests with the same idempotency key as one, and return the first result. |
| FR-12 | The system shall accept at most one payment that has not failed for a reservation, so a declined card can be retried while the reservation is held. |
| FR-13 | When it captures a payment, the system shall issue an invoice. |
| FR-14 | Each ticket shall show the event's title and start, the venue's name and address, the ticket type and the price paid. |
| FR-15 | The system shall let a user see only their own tickets, reservations, payments, venue charges and invoices. |
 
**Returns, postponement, cancellation, end**
 
| # | Requirement |
|---|---|
| FR-16 | The system shall let the owner return a valid ticket up to 48 hours before the event starts. |
| FR-17 | A returned ticket shall go back on sale, and its price shall be refunded. |
| FR-18 | Every refund shall be recorded as a credit note referring to the original invoice; invoices shall never be changed. |
| FR-19 | When an event is postponed or moved to another venue, the system shall keep its tickets valid for the new date and venue, and let their owners return them for a full refund within 14 days, regardless of FR-16's limit. |
| FR-20 | When an event is cancelled, the system shall stop its sales, release its holds, cancel all its valid tickets and refund each of them. |
| FR-21 | When an event ends, the system shall mark its valid tickets as expired and accept no more returns. |
 
**Promoters**
 
| # | Requirement |
|---|---|
| FR-22 | The system shall show an event's sales per ticket type only to the promoter who owns the event. |
| FR-23 | When Places confirms a booking, the system shall create one venue charge for the booking's promoter, for the booking's amount. |
| FR-24 | The system shall let the promoter pay a pending venue charge, issue an invoice for it, and tell Events that it is paid. |
| FR-25 | When a booking is cancelled, the system shall cancel its venue charge if it is unpaid. |
| FR-26 | The system shall not refund a paid venue charge. |
| FR-27 | The system shall mark a venue charge as expired when its booking’s last day has passed and it is still unpaid. |
| FR-28 | When a booking replaces another (a rebooking), the system shall carry the amount paid for the replaced booking over to the new charge as a credit. The new charge shall be due only for the part the credit does not cover; credit in excess of the new amount shall not be refunded. |
| FR-29 | The system shall let the promoter who owns a published event define its ticket types, each with a name, a price and a quantity, as long as the quantities add up to no more than the event's maximum number of tickets. |
| FR-30 | A ticket type with tickets sold or held shall keep its price, and its quantity shall not drop below its tickets sold and not returned plus those held. |
| FR-31 | The system shall tell Events how many tickets of an event are taken (sold and not returned, plus held), so that Events can check a lower maximum or a smaller venue against them. |
 
**Invoices**
 
| # | Requirement |
|---|---|
| FR-32 | The system shall let a user list their invoices and credit notes, by purpose (tickets or venue rental). |
| FR-33 | The system shall return an invoice as JSON or as a PDF document. |
 
### Non-functional requirements
 
These are the guarantees the design must give. Most of them exist because the subsystem handles money, and they drive several decisions in sections 3 and 4.
 
| # | Requirement | How we would check it |
|---|---|---|
| NFR-1 | **No overselling.** Tickets held plus tickets sold never exceed a type's quantity, nor the event's maximum number of tickets. | A test sends 100 simultaneous reservations for the last 10 tickets: exactly 10 succeed. |
| NFR-2 | **Never charge twice, never charge for nothing.** | Repeated payment requests and redelivered messages produce one capture; a reservation that expired produces no capture. |
| NFR-3 | **No lost messages.** Every change that other services must learn about is announced, even if the service crashes after saving it. | Stop the service between the commit and the publication, restart it: the message reaches the broker. |
| NFR-4 | **Safe to process twice.** Every message handler can run twice for the same message with the same result. | Each handler is tested by delivering the same message twice. |
| NFR-5 | **Selling does not depend on other groups.** Reserving and paying work while Events and Places are unavailable. | Stop G2 and G5: reservations and payments for published events still succeed. |
| NFR-6 | **Card data never reaches our services.** | Requests carry only the provider's payment token. |
| NFR-7 | **Billing records are append-only.** Invoices, credit notes and refunds are only ever inserted. A payment's amount never changes; only its status moves forward, and what was refunded is read from its refunds. | No update or delete on invoices, credit notes or refunds; no update of a payment's amount. |
| NFR-8 | **Eventual consistency within seconds.** Tickets are issued, and other groups informed, within a few seconds of the change. | Time from payment authorisation to tickets issued under normal load. |
 
---

# 2. System operations
 
## 2.1 Domain model
 
Figure 1 shows the entities our two services store. Things that belong to other groups, such as users, promoters, venues and bookings, are not modelled: we keep only their identifiers, plus a small copy of each event (`EventCopy`, explained in section 3.3).
 
```mermaid
classDiagram
  direction LR
  class EventCopy {
    eventId
    ownerUserId
    title
    startDateTime
    endDateTime
    rescheduledAt
    venueId
    venueName, venueAddress
    maxTickets
    taken
    salesStatus
  }
  class TicketType {
    ticketTypeId
    name
    price
    quantity
    sold
    returned
    held
  }
  class Reservation {
    reservationId
    holderUserId
    status
    expiresAt
    total
  }
  class ReservationItem {
    quantity
    unitPrice
  }
  class Ticket {
    ticketId
    holderUserId
    price
    status
  }
  EventCopy "1" *-- "1..*" TicketType
  EventCopy "1" -- "0..*" Reservation
  Reservation "1" *-- "1..*" ReservationItem
  ReservationItem "0..*" --> "1" TicketType
  Reservation "1" -- "0..*" Ticket
  Ticket "0..*" --> "1" TicketType
 
  class Payment {
    paymentId
    purpose
    reservationId
    chargeId
    userId
    amount
    status
    idempotencyKey
    providerReference
  }
  class Refund {
    refundId
    ticketId
    amount
  }
  class Invoice {
    invoiceId
    number
    type
    purpose
    relatesTo
    billingDetails
    total
  }
  class VenueCharge {
    chargeId
    bookingId
    eventId
    promoterId
    venueManagerId
    lastDay
    amount
    credit
    replacesChargeId
    status
  }
  Payment "1" -- "0..*" Refund
  Payment "1" -- "0..1" Invoice
  Refund "1" -- "1" Invoice : credit note
  VenueCharge "1" -- "0..*" Payment
```
 
*Figure 1: Domain model. The upper classes belong to Ticketing, the lower ones to Billing (section 3). Billing refers to reservations and tickets only by id.*
 
Notes on the model:
 
- **EventCopy** is not the event: it is the part of G2's event that Ticketing needs (dates, venue, maximum number of tickets and owner), kept up to date from G2's messages (section 3.3). `venueId` is used to read the venue's name and address from Places. `rescheduledAt` is the date of the last postponement or change of venue, which opens the 14-day refund window (FR-19). `taken` counts the event's tickets sold and not returned plus those held; a reservation is refused if it would take `taken` above `maxTickets`. Every operation that lowers a type's `held` or raises its `returned` (a reservation cancelled or expired, a ticket returned) lowers `taken` by the same number in the same transaction; issuing tickets moves them from `held` to `sold` and leaves `taken` unchanged. The ticket types are not G2's: the promoter defines them in Ticketing (section 3.2).
- **TicketType** keeps the counters `sold`, `returned` and `held`. Availability is `quantity − (sold − returned) − held`. Keeping the counters on the ticket type lets a reservation check and change availability in one atomic update (section 4.5).
- **Reservation** states: `HELD` → `CONFIRMED` | `EXPIRED` | `CANCELLED`.
- **Ticket** states: `VALID` → `RETURNED` | `CANCELLED` | `EXPIRED`.
- **Payment** is either for a reservation (`purpose` `TICKETS`, with `reservationId`) or for a venue charge (`VENUE_RENTAL`, with `chargeId`). It keeps the client's idempotency key and the provider's reference, which Billing needs to capture, release or refund it later. States: `AUTHORISED` → `CAPTURED` | `RELEASED`, or `FAILED` when the provider declines. A captured payment can be refunded in parts, one refund per ticket; the amount refunded is the sum of its `Refund` rows, not a stored field (NFR-7).
- **Invoice** has `type` `INVOICE` or `CREDIT_NOTE`, and `purpose` `TICKETS` or `VENUE_RENTAL`.
- **VenueCharge** states: `PENDING` → `PAID` | `CANCELLED` | `EXPIRED`, and `PAID` → `REPLACED` when a rebooking carries its payment over to a new charge. `credit` is the amount carried over from the charge in `replacesChargeId`; the amount still due is `amount − credit`, never below zero. It keeps `venueManagerId`, which is not used yet, so that payouts to venue managers can be added later (section 5).

## 2.2 Operations
 
As Richardson does, we separate commands, which create or change data, from queries, which only return it (Richardson 2018, sec. 2.2.1). Table 1 links each operation to the stories and requirements it serves.
 
*Table 1: System operations.*
 
| Operation | Type | Caller | Story | Requirements |
|---|---|---|---|---|
| `getAvailability` | Query | Any user | US-1 | FR-1 |
| `createReservation` | Command | Any user | US-2 | FR-2 to FR-5, FR-7 |
| `getReservation` | Query | Owner | US-3 | FR-15 |
| `cancelReservation` | Command | Owner | US-2 | FR-6 |
| `expireReservation` | Command | Timer | US-2 | FR-6 |
| `authorisePayment` | Command | Owner of the reservation | US-3 | FR-8, FR-9, FR-11, FR-12 |
| `getPayment` | Query | Owner | US-3 | FR-15 |
| `getMyTickets`, `getTicket` | Query | Owner | US-4 | FR-14, FR-15 |
| `returnTicket` | Command | Owner | US-5, US-6 | FR-16, FR-17, FR-19 |
| `getEventSales` | Query | Promoter, owner of the event; or the Events service | US-9 | FR-22, FR-31 |
| `setTicketTypes` | Command | Promoter, owner of the event | US-12 | FR-29, FR-30 |
| `getMyVenueCharges` | Query | Promoter | US-10 | FR-15 |
| `payVenueCharge` | Command | Promoter, owner of the charge | US-10 | FR-24 |
| `getMyInvoices`, `getInvoice` | Query | Owner | US-11 | FR-32, FR-33 |
| `expireVenueCharge` | Command | Timer | US-10 | FR-27 |
 
Operations that no user calls directly are in section 2.5.
 
## 2.3 Commands
 
For each command we give its inputs, what must be true before it runs (preconditions) and what is true once it succeeds (postconditions). Writing the preconditions is where we found most of our business rules. Following Richardson, the preconditions correspond to the "Given" part of the user-story scenarios and the postconditions to the "Then" part (Richardson 2018, sec. 2.2.1).
 
**`createReservation`**
 
- *Parameters:* the caller; an event id; a list of (ticket type, quantity).
- *Preconditions:* the event is in the local copy and its sales are open (FR-2); every ticket type belongs to the event; each type has at least the requested number available (FR-4), and the event stays within its maximum number of tickets (FR-5).
- *Postconditions:* a reservation `HELD` until now + 10 minutes, with the current prices copied (FR-7); each type's `held` counter and the event's `taken` total increased, in the same transaction (FR-5); `ReservationCreated` queued for Billing.

**`cancelReservation`**
 
- *Parameters:* the caller; a reservation id.
- *Preconditions:* the reservation exists, belongs to the caller and is `HELD`.
- *Postconditions:* the reservation is `CANCELLED`; its types' `held` counters and the event's `taken` total decreased; `ReservationCancelled` queued for Billing.

**`expireReservation`** (run by a timer for every held reservation past its expiry)
 
- *Preconditions:* the reservation is `HELD` and `expiresAt` has passed.
- *Postconditions:* the reservation is `EXPIRED`; its types' `held` counters and the event's `taken` total decreased; `ReservationExpired` queued for Billing.

**`authorisePayment`**
 
- *Parameters:* the caller; a reservation id; a payment token; billing details; an idempotency key.
- *Preconditions:* no payment exists yet for this idempotency key (otherwise the first result is returned, FR-11); Billing knows the reservation, it belongs to the caller and is still held as far as Billing knows; it has no other payment that has not failed (FR-12).
- *Postconditions:* the payment provider has authorised the reservation's total; a payment `AUTHORISED` is saved with the billing details, the idempotency key and the provider's reference; `PaymentAuthorised` queued for Ticketing. If the provider declines: a payment `FAILED`, nothing queued; the attendee may retry with a new idempotency key.

Billing's view of the reservation may be a few seconds old. That is why the precondition says "as far as Billing knows": the final check that the hold is still active is made by Ticketing when it issues the tickets (section 2.5, `handlePaymentAuthorised`), because Ticketing is the only owner of availability.
 
**`returnTicket`**
 
- *Parameters:* the caller; a ticket id.
- *Preconditions:* the ticket belongs to the caller and is `VALID`; the event starts more than 48 hours from now (FR-16), or the event was postponed or moved to another venue less than 14 days ago, according to `rescheduledAt` (FR-19).
- *Postconditions:* the ticket is `RETURNED`; its type's `returned` counter increased and the event's `taken` total decreased, so the ticket is on sale again (FR-17); `TicketsCancelled` with reason `RETURNED` queued, from which Billing refunds the ticket's price.

**`setTicketTypes`**

- *Parameters:* the caller; an event id; a list of ticket types (name, price, quantity).
- *Preconditions:* the event is in the local copy, published and not cancelled or ended; the caller owns it; the quantities add up to no more than the event's maximum number of tickets (FR-29); a type with tickets sold or held keeps its price and is not removed, and its quantity is not lowered below its tickets sold and not returned plus those held (FR-30).
- *Postconditions:* the event's ticket types are saved; if it has at least one, its sales are open (FR-2).

**`payVenueCharge`**
 
- *Parameters:* the caller; a charge id; a payment token; billing details; an idempotency key.
- *Preconditions:* no payment exists yet for this idempotency key (otherwise the first result is returned); the charge exists, belongs to the caller and is `PENDING`.
- *Postconditions:* the provider has charged the amount due, `amount − credit` (authorised and captured at once, since nothing else has to happen first); a payment with purpose `VENUE_RENTAL`, the charge's id, the idempotency key and the provider's reference is saved as `CAPTURED`; the charge is `PAID`; an invoice with purpose `VENUE_RENTAL` is issued; `VenueChargePaid` queued for Events. If the provider declines: a payment `FAILED`, and the charge stays `PENDING`.

**`expireVenueCharge`** (run once a day by a timer)
 
- *Preconditions:* the charge is `PENDING` and its booking's last day has passed.
- *Postconditions:* the charge is `EXPIRED` and can no longer be paid. Nothing is published: the booking's dates are over, so no other service needs to act.

## 2.4 Queries
 
| Query | Parameters | Result |
|---|---|---|
| `getAvailability` | An event id | The event's sales status, start, and for each ticket type its name, price and number available (FR-1). |
| `getReservation` | The caller; a reservation id | The reservation with its items, total, status, expiry and, once confirmed, its ticket ids. |
| `getMyTickets` | The caller; optional status and event filters; page | The caller's tickets, most recent event first. |
| `getTicket` | The caller; a ticket id | One ticket (FR-14). |
| `getEventSales` | The caller; an event id | Per ticket type: quantity, sold, returned, held and available; and for the event: maximum number of tickets and `taken` (sold and not returned, plus held), the floor Events uses before lowering the maximum. Only for the event's owner or the Events service (FR-22, FR-31). |
| `getPayment` | The caller; a payment id | The payment, its status, the amount refunded (the sum of its refunds) and its invoice. |
| `getMyInvoices` | The caller; optional purpose and type filters; page | The caller's invoices and credit notes (FR-32). |
| `getInvoice` | The caller; an invoice id; a format | One invoice, as JSON or PDF (FR-33). |
| `getMyVenueCharges` | The caller; optional filters; page | The caller's venue charges. |
 
## 2.5 Message handlers
 
Not every operation starts with a user. The handlers below run when a message arrives, either from another group or from our other service during a purchase (section 4.4). All of them must give the same result if the same message is delivered twice (NFR-4).
 
| Operation | Service | Triggered by | What it does |
|---|---|---|---|
| `handleEventPublished` | Ticketing | `EventPublished` (G2) | Stores the event, its maximum number of tickets and owner; reads the venue's name and address from G5. Sales open once the promoter has defined ticket types (FR-2, FR-29). |
| `handleEventPostponed` | Ticketing | `EventPostponed` (G2) | Updates the dates; records the date of the change in `rescheduledAt`, which opens the 14-day refund window (FR-19). |
| `handleEventPlaceChanged` | Ticketing | `EventPlaceChanged` (G2) | Updates the venue, reading its address from G5, and the maximum number of tickets; records the date of the change in `rescheduledAt`, which opens the 14-day refund window (FR-19). |
| `handleEventUpdated` | Ticketing | `EventUpdated` (G2, proposed) | Updates the title and the maximum number of tickets; a lower maximum applies to new reservations at once (FR-5). |
| `handleEventCancelled` | Ticketing | `EventCancelled` (G2) | Closes sales; cancels held reservations; cancels every valid ticket and queues `TicketsCancelled` (reason `EVENT_CANCELLED`) for each holder (FR-20). |
| `handleEventCompleted` | Ticketing | `EventCompleted` (G2) | Closes sales; marks valid tickets `EXPIRED` (FR-21). |
| `handlePaymentAuthorised` | Ticketing | `PaymentAuthorised` (Billing) | If the reservation is still `HELD`: issues the tickets, moves the quantities from `held` to `sold`, confirms the reservation and queues `TicketsIssued`. Otherwise queues `IssueRefused` (FR-10). |
| `handleReservationCreated` | Billing | `ReservationCreated` | Records the reservation's owner and total, so a payment can be checked against it. |
| `handleReservationEnded` | Billing | `ReservationExpired`, `ReservationCancelled` | Marks the reservation as no longer payable. |
| `capturePayment` | Billing | `TicketsIssued` | Captures the authorised amount and issues the invoice (FR-9, FR-13). |
| `releaseAuthorisation` | Billing | `IssueRefused` | Releases the authorisation: the attendee is never charged (FR-10). |
| `refundTickets` | Billing | `TicketsCancelled` | Refunds the price of each ticket not refunded yet, and issues a credit note (FR-17, FR-18, FR-20). |
| `handleBookingConfirmed` | Billing | `BookingConfirmed` (G5) | Creates one venue charge per booking, with its amount, days and venue manager (FR-23), and queues `VenueChargeCreated`. If the message has `replacesBookingId` and the replaced charge was paid, it marks that charge `REPLACED` and gives the new one its payment as credit; if the credit covers the new amount, the new charge is `PAID` at once and `VenueChargePaid` is queued (FR-28). If the replaced charge was unpaid, it is cancelled. |
| `handleBookingCancelled` | Billing | `BookingCancelled` (G5) | Cancels the charge if it is pending (FR-25); does nothing if it is paid or already replaced (FR-26). |
 
---

# 3. Services
 
The brief gave Group 3 "tickets and billing" as one assignment, without saying whether that is one service or several. This section decides that, then decides which data each service is responsible for and how it obtains the data that other groups own.
 
## 3.1 Two services: Ticketing and Billing
 
We decomposed by business capability (Richardson 2018, sec. 2.2.2), asking what the business actually does here. It does two things: it sells tickets, and it collects and returns money. They have different data, different rules and different reasons to change, so we compared three ways of turning them into services.
 
| Option | For | Against | Decision |
|---|---|---|---|
| **One service** for tickets and money | No messages between them; one transaction can reserve, charge and issue | Payment rules, the payment provider and legal invoicing would change and be deployed with the ticket logic; financial data shares a database with everything else; venue rental would have to live in a "tickets" service | Rejected |
| **Two services**: Ticketing and Billing | Each has one capability, its own data and its own reasons to change; Billing is reused for two kinds of payer (attendees and promoters) | A purchase spans two services, so it needs a saga instead of one transaction (section 4.4) | **Chosen** |
| **Three services**: Ticketing, ticket Billing, venue Billing | Venue rental separate from ticket sales | Both bill with the same provider, issue the same invoices and keep the same financial records; splitting them duplicates that logic and splits the ledger | Rejected |
 
The main reasons for the choice:
 
- **Different reasons to change.** A new payment provider, a new tax rule or a new invoice format concerns only Billing. A new rule for holds or returns concerns only Ticketing.
- **Different data.** Billing keeps financial records with their own rules: they are append-only, kept for audit, and include customers' billing details. Keeping them in their own database limits who can read and change them.
- **Reuse.** Billing charges attendees for tickets and promoters for venues. Neither of those belongs in Ticketing.

The cost is the saga of section 4.4: a purchase is no longer one transaction. We accept it because the saga has three steps and one compensation, and because the authorise-then-capture flow makes that compensation harmless (section 4.4).
 
## 3.2 Data ownership
 
Every piece of data has exactly one owner. Other services may keep a copy, but only the owner changes it, and nobody reads or writes another service's tables. Table 2 shows, for everything we use, who owns it and what we store.
 
*Table 2: Ownership of the data we use.*
 
| Data | Owner | What we keep |
|---|---|---|
| Reservations, tickets, ticket types and prices, ticket counters | Ticketing | The source of truth. |
| Payments, refunds, invoices, credit notes, venue charges, billing details | Billing | The source of truth. |
| Events, with their dates, venue, owner and maximum number of tickets | Promoters and Events (G2) | A local copy in Ticketing, updated from G2's messages (3.3). |
| Venues | Places (G5) | The venue's name and address, in the event copy, read once per event. |
| Bookings and their amount | Places (G5) | In Billing, the booking id and amount on each venue charge. |
| Users | Users (G4) | Only user ids, as received from the Gateway. |
 
**Ticket types and prices are defined in Ticketing.** We first planned to receive them from G2, in `EventPublished`, so that the promoter would set up the whole event in one place. G2's report leaves prices and tickets explicitly to us (Group 2 report, sec. 1.1): G2 only fixes `maxTickets`, the most tickets that may be sold, which it keeps at or below the venue's capacity. So the promoter defines ticket types and prices in Ticketing once the event is published, within that maximum, and sales open as soon as one type exists (FR-29). Every price then lives in the service that sells, and G2 needs no knowledge of tickets. The cost is that the promoter sets up an event in two places.
 
**Venue charges come from G5, not from G2.** Only Places knows a venue's price per day, so Places computes each booking's amount and publishes it in `BookingConfirmed` (Places report, sec. 4.2.2). Billing creates the charge from that message, so the amount comes from its owner and is never copied through a third group.
 
## 3.3 A database per service, and a local copy of events
 
Ticketing and Billing each have their own database (PostgreSQL). Neither reads the other's tables: they exchange messages (section 4.3).
 
To sell tickets, Ticketing needs each event's dates, maximum number of tickets, owner and venue. We considered two ways to get them:
 
| Option | For | Against |
|---|---|---|
| Ask G2 by REST on every reservation | Always the latest data | If G2 is down or slow, no tickets can be sold; every reservation adds a call between services |
| **Keep a local copy**, updated from G2's messages | Selling works while G2 is down (NFR-5) and needs no remote call | The copy can be a few seconds behind G2 |
 
We keep a local copy. Being a few seconds behind matters little here: G2 checks a lower maximum against our sales before making it (section 4.7), and a cancellation that arrives a few seconds late is handled by FR-20, which cancels and refunds every ticket sold, including those sold in those seconds. Richardson recommends this way of removing a synchronous dependency: replicate the data a service needs, kept current by the owner's events (Richardson 2018, sec. 3.4.2).
 
The copy has one gap: a reservation can arrive for an event whose `EventPublished` has not been processed yet. Only in that case does Ticketing call G2's `GET /events/{id}` and store the result.
 
The venue's name and address are copied the same way: Ticketing reads them from Places once, using the event's `venueId`, when it receives `EventPublished`. Places publishes no messages about venues, so a REST call is the only way, but it happens once per event and never during a sale.
 
---
 
# 4. Service APIs and collaborations
 
## 4.1 Identity and access
 
Users sign in with the Users service (G4) and receive a JWT: a signed token holding their id and roles, which their app sends with every request. The Gateway (G4) verifies the token's signature and expiry, so a request with an invalid token never reaches our services. For a valid one, the Gateway forwards the request with the user's id and roles in two headers, `X-User-Id` and `X-User-Roles`. On every route, it first deletes any `X-User-Id`, `X-User-Roles` or `X-Service-Name` header sent by the client, so nobody can pose as a user or a service. Group 5 proposed this arrangement and Group 4 has confirmed it; the Gateway is AWS API Gateway, which validates the JWT at the edge.
 
Inside our services:
 
- The user is identified **only** from these headers, never from the URL or the body. This is why a user's tickets are at `GET /ticketing/tickets/me` and not at `GET /users/{id}/tickets`: nobody can read another person's tickets by changing an id.
- For anything that has an owner (a reservation, a ticket, an invoice), the service compares the owner with the caller and answers `403` if they differ.
- Promoter endpoints require the `promoter` role. An event's sales and ticket types are available only to the user in `ownerUserId` of our copy of the event. The sales endpoint also accepts the Events service, which needs the number of tickets taken (FR-31).
- When Ticketing calls another group's service directly, without the Gateway, it identifies itself with `X-Service-Name: tickets`.

**Limitation.** Our services trust the headers, which is safe only if nothing except the Gateway can reach them. A stronger design is for the Gateway to pass the JWT on and for every service to verify it again (the Access token pattern; Richardson 2018, sec. 11.1.2). Each of our services reads the caller's identity in a single class, so switching to that design would not change the endpoints.
 
## 4.2 REST API
 
Users reach our services through the Gateway, which routes each path prefix to one service: `/ticketing/...` to Ticketing and `/billing/...` to Billing. Table 3 summarises the endpoints.
 
*Table 3: Endpoints.*
 
| # | Method & path | Operation | Who |
|---|---|---|---|
| T1 | `GET /ticketing/events/{eventId}/availability` | `getAvailability` | Any user |
| T2 | `POST /ticketing/reservations` | `createReservation` | Any user |
| T3 | `GET /ticketing/reservations/{reservationId}` | `getReservation` | Owner |
| T4 | `DELETE /ticketing/reservations/{reservationId}` | `cancelReservation` | Owner |
| T5 | `GET /ticketing/tickets/me` | `getMyTickets` | Any user |
| T6 | `GET /ticketing/tickets/{ticketId}` | `getTicket` | Owner |
| T7 | `POST /ticketing/tickets/{ticketId}/return` | `returnTicket` | Owner |
| T8 | `GET /ticketing/events/{eventId}/sales` | `getEventSales` | Promoter, event owner; or the Events service |
| T9 | `PUT /ticketing/events/{eventId}/ticket-types` | `setTicketTypes` | Promoter, event owner |
| B1 | `POST /billing/payments` | `authorisePayment` | Owner of the reservation |
| B2 | `GET /billing/payments/{paymentId}` | `getPayment` | Owner |
| B3 | `GET /billing/invoices/me` | `getMyInvoices` | Any user |
| B4 | `GET /billing/invoices/{invoiceId}` | `getInvoice` | Owner |
| B5 | `GET /billing/venue-charges/me` | `getMyVenueCharges` | Promoter |
| B6 | `POST /billing/venue-charges/{chargeId}/payments` | `payVenueCharge` | Promoter, owner |
 
Design choices in the API:
 
- **`202 Accepted` for payment and returns.** `POST /billing/payments` answers as soon as the amount is authorised, before the tickets exist; `POST /ticketing/tickets/{id}/return` answers before the refund is made. Both finish asynchronously, through messages. The client learns that the tickets are issued by polling `GET /ticketing/reservations/{id}` until its status is `CONFIRMED`.
- **`Idempotency-Key` on payments.** Both payment endpoints require a key chosen by the client. If a request times out and the client sends it again with the same key, Billing returns the first result instead of charging again (FR-11, NFR-2).
- **Payment tokens.** The client sends a token created by the payment provider, never card details, so card data never reaches our services (NFR-6).
- **Each service exposes only its own data.** A reservation does not show its payment, and sales figures do not show money: those belong to Billing.

**Example: a reservation and its payment.** Amounts are decimal strings, to avoid rounding errors.

```http
POST /ticketing/reservations
{ "eventId": "e-42", "items": [ { "ticketTypeId": "tt-general", "quantity": 2 } ] }

201 Created
{ "reservationId": "r-917", "eventId": "e-42", "status": "HELD",
  "expiresAt": "2026-12-01T18:14:00Z",
  "items": [ { "ticketTypeId": "tt-general", "quantity": 2, "unitPrice": "25.00" } ],
  "total": "50.00", "currency": "EUR" }
```

```http
POST /billing/payments
Idempotency-Key: 7c9e6679-7425-40de-944b-e07fc1f90ae7
{ "reservationId": "r-917", "paymentToken": "tok_1Nx...",
  "billingDetails": { "name": "Ana Sousa", "taxNumber": "123456789",
                      "address": "Rua das Flores 10, 4050-262 Porto" } }

202 Accepted
{ "paymentId": "p-311", "reservationId": "r-917", "status": "AUTHORISED",
  "amount": "50.00", "currency": "EUR" }
```

**Errors.** Errors use RFC 9457. We give a specific `type` to the errors a client can react to (for example, showing "sold out" for `not-enough-tickets`), and leave generic ones (`400`, `401`, `403`, `404`) as `about:blank`, as Group 5 also does. Errors raised by the Gateway itself, such as a `401` for an invalid token, use AWS's default JSON format instead. We answer `409` when a request is valid but clashes with the current state (the ticket was already returned, the event is over), and `422` when the body names something that does not exist.
 
*Table 4: Error types.*
 
| Status | Type | When |
|---|---|---|
| 409 | `/problems/not-enough-tickets` | Fewer tickets available than requested (FR-4) |
| 409 | `/problems/sales-not-open` | The event is cancelled or has ended (FR-2) |
| 409 | `/problems/reservation-not-held` | The reservation is already confirmed, expired or cancelled |
| 409 | `/problems/reservation-already-paid` | A payment for a reservation that already has one authorised or captured (FR-12) |
| 409 | `/problems/ticket-not-valid` | The ticket is already returned, cancelled or expired |
| 409 | `/problems/refund-window-closed` | Less than 48 hours before the event (FR-16) |
| 409 | `/problems/charge-already-paid` | A second payment of a venue charge |
| 409 | `/problems/charge-cancelled` | The booking was cancelled before the charge was paid |
| 409 | `/problems/charge-expired` | The booking's last day passed before the charge was paid (FR-27) |
| 409 | `/problems/over-max-tickets` | The ticket types add up to more than the event's maximum number of tickets (FR-29) |
| 409 | `/problems/ticket-type-in-use` | Changing the price of, removing, or lowering below its tickets taken a type with tickets sold or held (FR-30) |
| 402 | `/problems/payment-declined` | The provider refused the payment |
| 422 | `/problems/unknown-event` | A reservation for an event that does not exist |
| 422 | `/problems/unknown-reservation` | A payment for a reservation that does not exist |
 
## 4.3 Messages
 
Our messages announce facts ("tickets were issued", "a charge was paid") instead of giving orders. The producer does not know who consumes them, so a new consumer, such as Reviews, can start listening without any change on our side. Richardson calls these event messages (Richardson 2018, sec. 3.3.1). They travel through Group 4's RabbitMQ broker.
 
**Channels.** Group 4 hosts one RabbitMQ broker for all groups. Each producer declares its own durable topic exchange, with the message type as routing key: ours are `ticketing.events` and `billing.events`. Each consumer declares, idempotently, the exchange it reads from and its own durable queue, bound only to the types it needs (the arrangement agreed with Group 4). Every consuming service then gets its own copy of each message, and the copy waits in its queue while the service is down. Several instances of one service read the same queue, so each message is processed by one instance only.
 
*Table 5: Messages we publish for other services. Ticketing publishes on `ticketing.events`, Billing on `billing.events`. Amounts are decimal strings in EUR.*
 
| Message | When | Fields | Duplicate key | Consumers |
|---|---|---|---|---|
| `TicketsIssued` | Tickets issued after a payment | `reservationId`, `eventId`, `holderUserId`, `tickets[]` (`ticketId`, `ticketTypeId`, `price`) | `reservationId` | Billing; G2 (optional, sales count); G1 (proposed) |
| `TicketsCancelled` | Tickets returned or cancelled with the event | `eventId`, `holderUserId`, `reason` (`RETURNED` or `EVENT_CANCELLED`), `tickets[]` (`ticketId`, `reservationId`, `price`) | each `ticketId` | Billing; G2 (optional); G1 (proposed) |
| `VenueChargeCreated` | A venue charge is created | `chargeId`, `bookingId`, `eventId`, `promoterId`, `amountDue` | `bookingId` | G2 (optional) |
| `VenueChargePaid` | A venue charge is paid, or covered by credit from a rebooking | `chargeId`, `bookingId`, `eventId`, `promoterId` | `chargeId` | G2: may publish the event |
| `PaymentCaptured`, `AuthorisationReleased`, `RefundCompleted` | Money taken, an authorisation released, a ticket refunded | `paymentId`, `userId`, `amount`; `RefundCompleted` also `ticketId` | `paymentId`; `ticketId` for refunds | None yet: informational, for a future notification service (section 5) |
 
*Table 6: Messages between Ticketing and Billing.*
 
| Message | Producer | Fields | Purpose |
|---|---|---|---|
| `ReservationCreated` | Ticketing | `reservationId`, `holderUserId`, `total`, `expiresAt` | Billing learns the reservation, its owner and total |
| `ReservationExpired`, `ReservationCancelled` | Ticketing | `reservationId` | Billing stops accepting payments for it |
| `PaymentAuthorised` | Billing | `paymentId`, `reservationId`, `amount` | Ticketing tries to issue the tickets |
| `IssueRefused` | Ticketing | `paymentId`, `reservationId` | The hold had ended: Billing releases the authorisation |
 
*Table 7: Messages we consume from other groups. We list only the fields we read; the producer defines the full payload.*
 
| Message | From | Fields we read | What we do |
|---|---|---|---|
| `EventPublished` | G2 | `eventId`, `ownerUserId` (Q1), `title`, `startDateTime`, `endDateTime`, `venueId`, `maxTickets` | Store the event and open sales (`handleEventPublished`) |
| `EventPostponed` | G2 | `eventId`, `startDateTime`, `endDateTime` | Update dates; open the 14-day refund window |
| `EventPlaceChanged` | G2 | `eventId`, `venueId`, `maxTickets` | Update the venue and the maximum number of tickets; open the 14-day refund window |
| `EventUpdated` | G2 (proposed) | `eventId`, `title`, `maxTickets` | Update the title and the maximum number of tickets |
| `EventCancelled` | G2 | `eventId` | Cancel and refund every ticket |
| `EventCompleted` | G2 | `eventId` | Expire tickets |
| `BookingConfirmed` | G5 (exchange `places`) | `bookingId`, `eventId`, `promoterId`, `venueManagerId`, `endDate`, `amount`, `replacesBookingId` (optional) | Create a venue charge; for a rebooking, carry the old payment over |
| `BookingCancelled` | G5 | `bookingId` | Cancel the charge if unpaid |
 
These messages follow G2's report, with two proposals of ours (section 5): the promoter's user id in `EventPublished`, and the `EventUpdated` message.
 
## 4.4 The purchase saga
 
Buying tickets changes data in two services, each with its own database, so it cannot be one database transaction. It is a saga: a sequence of local transactions, one per step, where each step that may need undoing has a compensating transaction (Richardson 2018, ch. 4).
 
```mermaid
sequenceDiagram
  actor A as Attendee
  participant T as Ticketing
  participant B as Billing
  participant P as Payment provider
  A->>T: POST /ticketing/reservations
  T-->>A: 201 reservation HELD (10 min)
  T-)B: ReservationCreated
  A->>B: POST /billing/payments (Idempotency-Key)
  B->>P: authorise total
  P-->>B: authorised
  B-->>A: 202 payment AUTHORISED
  B-)T: PaymentAuthorised
  alt reservation still HELD
    T->>T: issue tickets, reservation CONFIRMED
    T-)B: TicketsIssued
    B->>P: capture
    B->>B: issue invoice
  else reservation expired or cancelled
    T-)B: IssueRefused
    B->>P: release authorisation
  end
  A->>T: GET /ticketing/reservations/{id} (polling)
  T-->>A: CONFIRMED + ticketIds
```
 
*Figure 2: The purchase saga.*
 
*Table 8: Steps and compensations.*
 
| Step | Service | Local transaction | Compensation |
|---|---|---|---|
| 1 | Ticketing | Hold the tickets for 10 minutes | Release the hold (expiry or cancellation) |
| 2 | Billing | Authorise the amount | Release the authorisation |
| 3 | Ticketing | Check the hold, issue the tickets | — (pivot: after this step, the saga only goes forward) |
| 4 | Billing | Capture the amount, issue the invoice | — |
 
**Authorise first, capture after the tickets exist.** Our first design charged the attendee in step 2 and issued the tickets after. Its compensation for a hold that expired during payment was a refund: the attendee sees the money leave and come back, the provider's fees are not returned, and an invoice already issued needs a credit note. Splitting payment into authorisation and capture moves the charge after the only step that can fail. The compensation becomes releasing an authorisation: nothing was charged and nothing was invoiced. The cost is one more message, and a dependency on the provider supporting separate capture, which major providers do.
 
**Choreography rather than orchestration.** A saga can be coordinated by a central orchestrator that tells each service what to do, or by choreography, where each service reacts to the other's messages (Richardson 2018, sec. 4.2). With two services and four steps, the whole flow fits in the table above, so choreography adds no hidden complexity, and neither service needs to know the other's internal steps. If the purchase grew more steps or services, an orchestrator in Ticketing would make the flow easier to follow.
 
**Who checks the hold.** Billing may accept a payment for a reservation that has just expired, because its knowledge of the reservation comes from messages and may be a few seconds old. The decisive check is made by Ticketing in step 3, since only Ticketing owns availability. This is the case the compensation exists for.

**If the capture fails.** Step 3 is the pivot, so a failed capture never cancels the tickets. If the provider is unavailable, the payment stays `AUTHORISED` and a Billing job retries the capture with increasing delays. Capture normally follows authorisation within seconds, while an authorisation lasts several days, so it lapses only after a long outage; such a payment is flagged for manual follow-up, and the attendee keeps the tickets.
 
**Returns and cancellations** follow the same pattern without a compensation. Ticketing changes the ticket (returned or cancelled) and announces it in `TicketsCancelled`; Billing refunds each ticket's price and issues a credit note. A refund never changes the invoice (NFR-7).
 
## 4.5 Keeping data correct
 
**No overselling (NFR-1).** A reservation checks and changes availability in a single conditional update on the ticket type, in the reservation's transaction:
 
```sql
UPDATE ticket_type
SET    held = held + :quantity
WHERE  ticket_type_id = :id
AND    quantity - (sold - returned) - held >= :quantity;
```
 
The event's maximum number of tickets is checked the same way, on the event's total, in the same transaction:

```sql
UPDATE event_copy
SET    taken = taken + :totalQuantity
WHERE  event_id = :eventId
AND    taken + :totalQuantity <= max_tickets;
```

If either update changes no row, there are not enough tickets and the reservation is refused, with nothing held. Cancelling or expiring a reservation and returning a ticket lower `taken` again in their own transactions, so it always equals the tickets sold and not returned plus those held. The database applies concurrent updates to the same row one after the other, so two requests for the last ticket cannot both succeed. The second check matters because the maximum can be lowered after the ticket types are defined (`EventUpdated`, `EventPlaceChanged`), so the types' quantities may then add up to more than the maximum.
 
**No lost messages: the transactional outbox (NFR-3).** A service that saves a change and then publishes a message can crash between the two, and the message is lost: a payment authorised but never announced leaves the attendee without tickets. Publishing before saving fails the other way. So each service writes the message to an outbox table in the same transaction as the change, and a separate relay publishes the outbox rows to the broker and marks them sent (Richardson 2018, sec. 3.3.7). Groups 2 and 5 use the same pattern.
 
**Safe to process twice (NFR-4).** RabbitMQ delivers at least once: a message can arrive twice, for example when a consumer processes it but crashes before acknowledging it. Every handler is therefore idempotent, using the business id of the message:
 
| Handler | Why a second delivery changes nothing |
|---|---|
| `capturePayment` | A payment is captured only from `AUTHORISED`; a second `TicketsIssued` finds it `CAPTURED` |
| `refundTickets` | One refund per ticket id |
| `handleBookingConfirmed` | One venue charge per booking id |
| `handlePaymentAuthorised` | Only a `HELD` reservation is confirmed |
| `handleEventCancelled` | Only `VALID` tickets are cancelled |
 
The outbox can also publish a message twice, if the relay crashes after publishing and before marking the row sent; idempotent handlers cover this case too.

**Messages that keep failing.** A handler that cannot process a message after a few retries rejects it without requeueing. A broker-wide policy set by Group 4 then moves it to a shared dead-letter queue, which Group 4 monitors, so a bad message does not block the messages behind it.
 
**Messages out of order.** `BookingCancelled` can arrive before `BookingConfirmed`. Billing then records the booking as cancelled, so the late `BookingConfirmed` creates no charge.

A rebooking produces two messages, the old booking's `BookingCancelled` and the new booking's `BookingConfirmed`, which can also arrive in either order. Both orders give the same result:

- *Cancellation first.* If the old charge was paid, nothing happens, since paid charges are never refunded (FR-26). The new `BookingConfirmed` then finds the paid charge and carries its payment over.
- *New booking first.* Billing carries the payment over at once and marks the old charge `REPLACED`. The late `BookingCancelled` finds it replaced and changes nothing.

The order does not matter only because cancelling a paid charge never triggers a refund. If it did, a refund made before the new booking arrived could not be undone.
 
## 4.6 Venue charges
 
Billing charges promoters for the venues they book.
 
1. G2 books a venue with Places. Places publishes `BookingConfirmed` on its `places` exchange, with the amount it computed.
2. Billing creates a pending venue charge and publishes `VenueChargeCreated`.
3. The promoter pays it (`POST /billing/venue-charges/{id}/payments`). Billing charges the amount at once, issues an invoice and publishes `VenueChargePaid`.
4. G2 publishes the event only after `VenueChargePaid` for the event's **current** booking (our proposal to G2). The word "current" matters: in Places, moving a booking to other dates means cancelling it and booking again, which creates a new charge that the old payment does not cover.

If the booking is cancelled before payment, the charge is cancelled; after payment, nothing is refunded (FR-25, FR-26).
 
**No payment deadline.** We considered making unpaid charges expire while the booking is still in the future, with the venue released when they do. Places has no "waiting for payment" state for bookings, so expiry would need a saga across three groups (Billing tells G2, G2 cancels the booking with Places). Rule 4 already protects the system: a booking that is never paid never becomes an event selling tickets. We accept that an unpaid booking keeps the venue blocked until someone cancels it (section 5).
 
**Expiry after the dates.** Once a booking's last day has passed, the question is different: the venue is free again, and an unpaid charge would stay pending forever, as a debt for dates nobody used. So a daily job in Billing marks such charges `EXPIRED` (FR-27). This involves no other group, because there is nothing left to release.
 
**Rebookings.** When a promoter postpones an event or moves it to another venue, Places replaces the booking in one step: it cancels the old booking and confirms a new one, whose `BookingConfirmed` names the booking it replaces in `replacesBookingId` (Group 5, message of 16 November). Without carrying the payment over, a promoter who had paid would pay for the venue twice, which would penalise the postponement that the requirements explicitly allow. So the payment of the replaced charge becomes credit on the new one (FR-28). The new amount uses the new days at the current daily price, so it can differ. If it is higher, the promoter pays only the difference; if it is lower, the excess is not refunded, in line with the rule that promoters are not refunded. If the replaced charge was never paid, there is nothing to carry over: it is cancelled and the new charge is due in full. The credit follows a chain of rebookings, since each new charge refers to the one it replaces.

**Who receives the money.** Billing collects ticket payments and venue charges, but passing that money on (the booking amount to the venue manager, the ticket revenue to the promoter, minus any commission) is a separate capability, usually called payouts. It is out of scope for this delivery; Billing already stores `venueManagerId` on each charge so it can be added later.
 
## 4.7 Collaborations
 
Our rule for choosing the mechanism was simple. If the caller cannot carry on without an answer, we use REST. If the sender is only reporting something that happened, we use a message, so the receiver can be down without blocking the sender. Figure 3 draws every interaction, and Table 9 applies the rule to each.
 
```mermaid
flowchart LR
  U[Attendee, Promoter] -->|1| GW[Gateway G4]
  GW -->|1| T[Ticketing]
  GW -->|1| B[Billing]
  T -.->|2| B
  B -.->|2| T
  B -->|3| PP[Payment provider]
  T -->|4 once per event| P[Places G5]
  E[Events G2] -.->|5| T
  B -.->|6| E
  T -.->|7| R[Reviews G1]
  T -.->|7| E
  P -.->|8| B
  T -->|9 fallback| E
  E -->|10| T
```
 
Solid line: REST call, pointing to the service being called. Dotted line: message through the broker, pointing to the consumer.
 
*Figure 3: Collaborations. The numbers refer to Table 9.*
 
*Table 9: Each interaction and why it uses REST or the broker.*
 
| # | From → to | Content | Mechanism | Reason |
|---|---|---|---|---|
| 1 | Users → Gateway → Ticketing, Billing | All user requests | REST | The user is waiting for a response. |
| 2 | Ticketing ⇄ Billing | The steps of purchases and refunds (Table 6) | Broker | Each service carries on even while the other is briefly down. |
| 3 | Billing → payment provider | Authorise, capture, release, refund | REST | Billing cannot continue without the provider's decision. |
| 4 | Ticketing → Places | A venue's name and address | REST, once per event | Places publishes nothing about venues; the call happens when an event is published, never during a sale. |
| 5 | Events → Ticketing | Event published, postponed, moved to another venue, updated, cancelled, completed | Broker | Ticketing keeps its own copy, so selling does not need Events to be up. |
| 6 | Billing → Events | Venue charge created, paid | Broker | Events decides what to do once a venue is paid; Billing needs no answer. |
| 7 | Ticketing → Reviews, Events | Tickets issued, cancelled | Broker | The same message serves several consumers. |
| 8 | Places → Billing | Booking confirmed, cancelled | Broker | Venues can be booked while Billing is down; the charge is created when it comes back. |
| 9 | Ticketing → Events | One event's details | REST, fallback only | A reservation is waiting for it; it happens only when our copy lacks the event. |
| 10 | Events → Ticketing | Tickets taken for an event: sold and not returned, plus held (T8) | REST | Before lowering the maximum or moving to a smaller venue, Events must know the sales to refuse a change below them (Group 2 report, sec. 4.3). |
 
**With each group:**
 
- **Events (G2)** is our main upstream: it decides when an event is on sale and how many tickets it may sell. Its report confirms the messages we consume, and leaves ticket prices and refund policies to us. We ask it for the promoter's user id in `EventPublished`, a message when the maximum or the title of a published event changes, and, as a proposal, to wait for `VenueChargePaid` before publishing. G2 calls us for the number of tickets taken (T8). G2 also offers the promoter's tax ID for invoices; we do not use it, because Billing collects billing details at payment, in the same way for attendees and promoters.
- **Places (G5)** gives us the amount of each booking and the venue's name and address. Its report asks whether Tickets reads the venue by REST (its question L5); our answer is yes, once per event. Its report also notes that no group handles refunds for bookings (its section 5.1); our refund policy (FR-25, FR-26) answers it.
- **Users, Gateway and broker (G4)** carry every request and message. The routes, the identity headers, how exchanges are declared and the dead-letter queue were agreed with Group 4 on 17 November (sections 4.1 to 4.5).
- **Reviews (G1)**: we propose that only ticket holders may review an event, using `TicketsIssued` and `TicketsCancelled`. Without validation at the entrance, holding a valid ticket when the event ends is the closest the system can get to "attended".

---
 
# 5. Open points and limitations
 
**What we still need from other groups**

Group 4 answered our questions on 17 November, and its answers are reflected in sections 4.1 to 4.3: the identity headers, the routes under `/ticketing` (Billing follows the same rule with `/billing`), how exchanges are declared, the dead-letter queue, and `EventCompleted` as the single name for the end of an event. Group 2 wrote its report in parallel with ours, so the points below are the ones to align with it in the next delivery. Until each is settled, the report works with the assumption in the last column.

| # | Group | What we need | What this report assumes |
|---|---|---|---|
| Q1 | G2 | The promoter's user id (`ownerUserId`) in `EventPublished`: G2's `promoterId` is the id of its Promoter entity, but our services only see user ids | It is added; otherwise only G2 could check who owns an event. |
| Q2 | G2 | A message when the maximum number of tickets or the title of a published event changes without a change of venue | `EventUpdated { eventId, title, maxTickets }`. |
| Q3 | G2 | An event is published only after `VenueChargePaid` for its current booking. G2's report requires only a booked venue | A proposal; until G2 agrees, an unpaid booking can become an event selling tickets. |
| Q4 | G2 | When checking a lower maximum, compare it with the tickets taken: sold and not returned, **plus held** (`taken`, returned by T8) | Agreed; held tickets become sold tickets without a further check. |
| Q5 | G2 | Send the promoter's user id (not the Promoter entity id) as `promoterId` in the booking request to Places | Agreed; Group 5 has already confirmed it will treat `promoterId` as the user id, and asks G2 the same. |
| Q6 | G2 | The name of G2's exchange (G2 decides it; its report does not state it yet) | Bound by name once G2 publishes it. |
| Q7 | G1 | Reviews limited to ticket holders | A proposal, received positively by Group 1 (17 November), which will confirm it with its team. |

**Known limitations**
 
- A promoter who has already paid for a venue gets nothing back, even when the venue manager is the one who cancels. Refunds to promoters are out of scope for this delivery.
- No group notifies users: nobody tells an attendee that their tickets were issued, a refund was made or their event was postponed. Group 4 has confirmed it is out of its scope.
- A booking that is never paid keeps its venue blocked until it is cancelled or its dates pass, since there is no payment deadline (section 4.6).
- When a rebooking costs more than the amount already paid, the difference is a pending charge like any other. The event is already published and keeps selling tickets even if the difference is never paid; it expires after the booking's last day (FR-27).
- G2 checks a lower maximum against our sales and then announces it. Tickets sold between the check and the announcement can leave sales slightly above the new maximum; from the announcement on, no more are sold.
- Payouts are not designed: nobody yet pays venue managers their booking amount or promoters their ticket revenue (section 4.6).
- Billing may refuse a payment made in the first second after a reservation is created, before `ReservationCreated` arrives (`/problems/unknown-reservation`); the client retries.
- "Ticket holder" is not "attendee": without validation at the entrance, someone who held a ticket but did not go can still review the event.

---

# References

- Richardson, C. (2018). *Microservices Patterns: With Examples in Java*. Shelter Island, NY: Manning Publications.
- Nottingham, M., Wilde, E. and Dalal, S. (2023). *Problem Details for HTTP APIs*. RFC 9457. Internet Engineering Task Force.
- Group 2 (2026). *Promoters and Events*. DCN Delivery 1 report.
- Group 5 (2026). *Places*. DCN Delivery 1 report.

The groups' presentations of 11 November and the messages exchanged with Groups 1, 4 and 5 between 16 and 17 November are cited in the text by date.
