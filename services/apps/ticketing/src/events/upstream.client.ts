import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

export const UPSTREAM_TIMEOUT_MS = 3000;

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

  constructor(config: ConfigService) {
    this.eventsUrl = config.get<string>('EVENTS_URL');
    this.placesUrl = config.get<string>('PLACES_URL');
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

  private async get(
    baseUrl: string | undefined,
    path: string,
  ): Promise<unknown> {
    if (!baseUrl) {
      return undefined;
    }
    const url = `${baseUrl.replace(/\/$/, '')}${path}`;
    try {
      const response = await fetch(url, {
        headers: SERVICE_HEADERS,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn({
          url,
          status: response.status,
          msg: 'Upstream call failed',
        });
        return undefined;
      }
      return await response.json();
    } catch (err) {
      this.logger.warn({ url, err, msg: 'Upstream call failed' });
      return undefined;
    }
  }
}
