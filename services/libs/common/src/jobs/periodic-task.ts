import { Logger } from '@nestjs/common';

// `run` returning true means there is more to do, so the next run starts at
// once.
export class PeriodicTask {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = true;

  constructor(
    private readonly name: string,
    private readonly intervalMs: number,
    private readonly run: () => Promise<boolean | void>,
    private readonly logger = new Logger(name),
  ) {}

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number): void {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.tick();
    }, delay);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    let again = false;
    try {
      again = (await this.run()) === true;
    } catch (err) {
      this.logger.warn({ err, task: this.name, msg: `${this.name} failed` });
    }
    this.schedule(again ? 0 : this.intervalMs);
  }
}
