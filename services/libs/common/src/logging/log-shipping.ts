import type { Writable } from 'node:stream';

/** A log line, as pino writes it: `level`, `time`, `msg`, `service`... */
export type LogEntry = Record<string, unknown>;

/** Receives each log line meant for the shared log exchange. Must not throw. */
export type LogSink = (entry: LogEntry) => void;

let sink: LogSink | undefined;

/**
 * Sets where log lines go besides stdout (the broker, once it is set up),
 * or stops sending them with `undefined`.
 */
export function setLogSink(next: LogSink | undefined): void {
  sink = next;
}

/**
 * A pino destination that hands each line to the current sink. Lines
 * written before a sink is set, or that cannot be read, are dropped: logs
 * must never stop the service.
 */
export const logShippingStream = {
  write(line: string): void {
    if (!sink) {
      return;
    }
    try {
      sink(JSON.parse(line) as LogEntry);
    } catch {
      // Dropped on purpose; stdout still has the line.
    }
  },
} as unknown as Writable;

const LEVELS: Record<number, string> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};

/** pino's numeric level as its name, e.g. 50 is `error`. */
export function levelName(entry: LogEntry): string {
  return LEVELS[Number(entry.level)] ?? 'info';
}
