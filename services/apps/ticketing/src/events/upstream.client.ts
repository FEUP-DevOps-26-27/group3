import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CircuitBreaker, CircuitOpenError, withRetry } from '@app/common';
import { z } from 'zod';

/** Per attempt; with the retries a lookup gives up after about 7 s. */
export const UPSTREAM_TIMEOUT_MS = 2000;
export const UPSTREAM_ATTEMPTS = 3;

/** A failure worth retrying: no answer, a timeout, a 5xx or a 429. */
class UpstreamUnavailableError extends Error {}

const SERVICE_HEADERS = {
  'X-Service-Name': 'tickets',
  Accept: 'application/json',
};

const eventSchema = z.object({
  eventId: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
  promoterId: z.string().min(1),
  title: z.string().min(1),
  startDateTime: z.iso.datetime({ offset: true }),
  endDateTime: z.iso.datetime({ offset: true }),
  placeId: z.string().min(1),
  maxTickets: z.number().int().positive(),
});

const venueSchema = z.object({
  name: z.string(),
  address: z.object({
    street: z.string(),
    postalCode: z.string(),
    city: z.string(),
  }),
});

export interface UpstreamEvent {
  eventId: string;
  promoterId: string;
  title: string;
  startDateTime: Date;
  endDateTime: Date;
  placeId: string;
  maxTickets: number;
}

export interface Venue {
  placeName: string;
  placeAddress: string;
  city: string;
}

@Injectable()
export class UpstreamClient {
  private readonly logger = new Logger(UpstreamClient.name);
  private readonly eventsUrl?: string;
  private readonly placesUrl?: string;
  /** One per dependency, so Places being down does not block Events */
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(config: ConfigService) {
    this.eventsUrl = config.get<string>('EVENTS_URL');
    this.placesUrl = config.get<string>('PLACES_URL');
  }

  private breakerFor(baseUrl: string): CircuitBreaker {
    let breaker = this.breakers.get(baseUrl);
    if (!breaker) {
      breaker = new CircuitBreaker(baseUrl, {
        onStateChange: (state, name) =>
          this.logger.warn({ upstream: name, state, msg: 'Circuit changed' }),
      });
      this.breakers.set(baseUrl, breaker);
    }
    return breaker;
  }

  async fetchEvent(eventId: string): Promise<UpstreamEvent | undefined> {
    const body = await this.get(
      this.eventsUrl,
      `/events/${encodeURIComponent(eventId)}`,
    );
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) {
      return undefined;
    }
    const event = parsed.data;
    return {
      eventId: event.eventId ?? event.id ?? eventId,
      promoterId: event.promoterId,
      title: event.title,
      startDateTime: new Date(event.startDateTime),
      endDateTime: new Date(event.endDateTime),
      placeId: event.placeId,
      maxTickets: event.maxTickets,
    };
  }

  async fetchVenue(placeId: string): Promise<Venue | undefined> {
    const body = await this.get(
      this.placesUrl,
      `/venues/${encodeURIComponent(placeId)}`,
    );
    const parsed = venueSchema.safeParse(body);
    if (!parsed.success) {
      return undefined;
    }
    const { name, address } = parsed.data;
    return {
      placeName: name,
      placeAddress: `${address.street}, ${address.postalCode} ${address.city}`,
      city: address.city,
    };
  }

  /**
   * GETs a resource from another group, with a timeout per attempt, retries
   * with backoff for failures that may pass, and a circuit breaker per
   * dependency. Gives undefined when the resource is missing or the
   * dependency cannot answer: callers then work from their local copy.
   */
  private async get(
    baseUrl: string | undefined,
    path: string,
  ): Promise<unknown> {
    if (!baseUrl) {
      return undefined;
    }
    const url = `${baseUrl.replace(/\/$/, '')}${path}`;
    try {
      return await this.breakerFor(baseUrl).call(() =>
        withRetry(() => this.fetchOnce(url), {
          attempts: UPSTREAM_ATTEMPTS,
          isRetryable: (error) => error instanceof UpstreamUnavailableError,
        }),
      );
    } catch (err) {
      this.logger.warn({
        url,
        err: err instanceof CircuitOpenError ? err.message : err,
        msg: 'Upstream call failed',
      });
      return undefined;
    }
  }

  /** One attempt. A 4xx other than 429 is an answer, not a failure. */
  private async fetchOnce(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: SERVICE_HEADERS,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      throw new UpstreamUnavailableError(`No answer from ${url}`, {
        cause: err,
      });
    }
    if (response.ok) {
      return response.json();
    }
    if (response.status >= 500 || response.status === 429) {
      throw new UpstreamUnavailableError(`${url} answered ${response.status}`);
    }
    this.logger.warn({ url, status: response.status, msg: 'Upstream refused' });
    return undefined;
  }
}
