import { Logger } from '@nestjs/common';
import { PeriodicTask } from './periodic-task';

describe('PeriodicTask', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs at once, then after each interval', async () => {
    const run = jest.fn().mockResolvedValue(undefined);
    const task = new PeriodicTask('test', 1000, run);
    task.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    await task.stop();
    await jest.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runs again at once when a run asks for it', async () => {
    const run = jest.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const task = new PeriodicTask('test', 1000, run);
    task.start();
    await jest.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    await task.stop();
  });

  it('keeps going after a failed run', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(undefined);
    const task = new PeriodicTask('test', 10, run);
    task.start();
    task.start(); // a second start does nothing
    await jest.advanceTimersByTimeAsync(10);
    expect(run).toHaveBeenCalledTimes(2);
    await task.stop();
  });
});
