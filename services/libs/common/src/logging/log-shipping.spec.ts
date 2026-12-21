import {
  levelName,
  logShippingStream,
  setLogSink,
  toLogRecord,
} from './log-shipping';

describe('logShippingStream', () => {
  afterEach(() => setLogSink(undefined));

  it('hands each line to the sink', () => {
    const sink = jest.fn();
    setLogSink(sink);
    logShippingStream.write('{"level":50,"msg":"boom"}\n');
    expect(sink).toHaveBeenCalledWith({ level: 50, msg: 'boom' });
  });

  it('drops lines while there is no sink, and lines it cannot read', () => {
    expect(() => logShippingStream.write('{"level":30}')).not.toThrow();
    const sink = jest.fn();
    setLogSink(sink);
    expect(() => logShippingStream.write('not json')).not.toThrow();
    expect(sink).not.toHaveBeenCalled();
  });

  it('never lets a failing sink reach the logger', () => {
    setLogSink(() => {
      throw new Error('broker gone');
    });
    expect(() => logShippingStream.write('{"level":30}')).not.toThrow();
  });
});

describe('levelName', () => {
  it("names pino's levels", () => {
    expect(levelName({ level: 40 })).toBe('warn');
    expect(levelName({})).toBe('info');
  });
});

describe('toLogRecord', () => {
  it('takes the request fields from a pino-http line', () => {
    expect(
      toLogRecord(
        {
          level: 40,
          msg: 'request completed',
          correlationId: 'c-1',
          req: { method: 'GET', url: '/tickets/me' },
          res: { statusCode: 401 },
          responseTime: 3.4,
        },
        'ticketing',
      ),
    ).toEqual({
      group: 'g3',
      service: 'ticketing',
      level: 'warn',
      message: 'request completed',
      correlationId: 'c-1',
      method: 'GET',
      path: '/tickets/me',
      status: 401,
      durationMs: 3,
    });
  });

  it('keeps the upstream and the error message', () => {
    expect(
      toLogRecord(
        {
          level: 40,
          msg: 'Upstream call failed',
          url: 'http://events/events/e-1',
          upstream: 'events',
          err: { message: 'timeout' },
        },
        'ticketing',
      ),
    ).toMatchObject({
      path: 'http://events/events/e-1',
      upstream: 'events',
      error: 'timeout',
    });
  });

  it('folds pino levels Group 4 does not know', () => {
    expect(toLogRecord({ level: 60 }, 'billing').level).toBe('error');
    expect(toLogRecord({ level: 10 }, 'billing').level).toBe('debug');
  });
});
