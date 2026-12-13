import { levelName, logShippingStream, setLogSink } from './log-shipping';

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
