import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { UpstreamClient } from './upstream.client';

function client(urls: Record<string, string | undefined>): UpstreamClient {
  return new UpstreamClient({
    get: (key: string) => urls[key],
  } as unknown as ConfigService);
}

function reply(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

describe('UpstreamClient', () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  beforeAll(() => Logger.overrideLogger(false));
  afterEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('reads a venue from Places as tickets', async () => {
    fetchMock.mockReturnValue(
      reply(200, {
        name: 'Coliseu',
        address: { street: 'Rua 1', postalCode: '4000-385', city: 'Porto' },
      }),
    );
    await expect(
      client({ PLACES_URL: 'http://places/' }).fetchVenue('p-1'),
    ).resolves.toEqual({
      placeName: 'Coliseu',
      placeAddress: 'Rua 1, 4000-385 Porto',
      city: 'Porto',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://places/venues/p-1');
    const headers = init!.headers as Record<string, string>;
    expect(headers['X-Service-Name']).toBe('tickets');
  });

  it('reads an event from Events', async () => {
    fetchMock.mockReturnValue(
      reply(200, {
        id: 'e-42',
        promoterId: 'pat',
        title: 'Concert',
        startDateTime: '2027-01-01T21:00:00.000Z',
        endDateTime: '2027-01-01T23:00:00.000Z',
        placeId: 'p-1',
        maxTickets: 100,
      }),
    );
    await expect(
      client({ EVENTS_URL: 'http://events' }).fetchEvent('e-42'),
    ).resolves.toMatchObject({
      eventId: 'e-42',
      maxTickets: 100,
    });
  });

  it('gives nothing for a 404, an unexpected body or a network error', async () => {
    const c = client({
      EVENTS_URL: 'http://events',
      PLACES_URL: 'http://places',
    });
    fetchMock.mockReturnValueOnce(reply(404, {}));
    await expect(c.fetchEvent('e-0')).resolves.toBeUndefined();
    fetchMock.mockReturnValueOnce(reply(200, { unexpected: true }));
    await expect(c.fetchVenue('p-0')).resolves.toBeUndefined();
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(c.fetchVenue('p-0')).resolves.toBeUndefined();
  });

  it('calls nothing without a URL', async () => {
    await expect(client({}).fetchVenue('p-1')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries a 5xx and returns the answer that follows', async () => {
    fetchMock.mockReturnValueOnce(reply(503, {})).mockReturnValueOnce(
      reply(200, {
        name: 'Coliseu',
        address: { street: 'Rua 1', postalCode: '4000-385', city: 'Porto' },
      }),
    );
    await expect(
      client({ PLACES_URL: 'http://places' }).fetchVenue('p-1'),
    ).resolves.toMatchObject({ city: 'Porto' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 4xx', async () => {
    fetchMock.mockReturnValue(reply(403, {}));
    await client({ PLACES_URL: 'http://places' }).fetchVenue('p-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops calling a dependency that keeps failing', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      fetchMock.mockImplementation(() => reply(503, {}));
      const c = client({ PLACES_URL: 'http://places' });
      for (let i = 0; i < 5; i++) {
        const lookup = c.fetchVenue('p-1');
        await jest.runAllTimersAsync();
        await expect(lookup).resolves.toBeUndefined();
      }
      const calls = fetchMock.mock.calls.length;
      await expect(c.fetchVenue('p-1')).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(calls);
    } finally {
      jest.useRealTimers();
    }
  });
});
