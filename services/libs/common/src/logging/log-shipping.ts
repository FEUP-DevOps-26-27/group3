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

// Group 4 only knows these four levels; pino's trace and fatal are folded in.
const RECORD_LEVELS: Record<string, string> = {
  trace: 'debug',
  debug: 'debug',
  info: 'info',
  warn: 'warn',
  error: 'error',
  fatal: 'error',
};

export interface LogRecordPayload {
  group: 'g3';
  service: string;
  level: string;
  message?: string;
  correlationId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  upstream?: string;
  error?: string;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const errorText = (value: unknown): string | undefined => {
  if (value && typeof value === 'object') {
    return text((value as { message?: unknown }).message);
  }
  return text(value);
};

export function toLogRecord(
  entry: LogEntry,
  service: string,
): LogRecordPayload {
  const req = (entry.req ?? {}) as { method?: unknown; url?: unknown };
  const res = (entry.res ?? {}) as { statusCode?: unknown };
  const record: LogRecordPayload = {
    group: 'g3',
    service,
    level: RECORD_LEVELS[levelName(entry)] ?? 'info',
    message: text(entry.msg),
    correlationId: text(entry.correlationId),
    method: text(req.method),
    path: text(req.url) ?? text(entry.url),
    status: typeof res.statusCode === 'number' ? res.statusCode : undefined,
    durationMs:
      typeof entry.responseTime === 'number'
        ? Math.round(entry.responseTime)
        : undefined,
    upstream: text(entry.upstream),
    error: errorText(entry.err),
  };
  for (const key of Object.keys(record) as (keyof LogRecordPayload)[]) {
    if (record[key] === undefined) {
      delete record[key];
    }
  }
  return record;
}
