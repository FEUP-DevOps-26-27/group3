// Helpers shared by the local test scripts (token, seed, scenario).
// They run on your machine against the stack of docker-compose.local.yml.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVICES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

export const GATEWAY_URL =
  process.env.LOCAL_GATEWAY_URL ?? 'http://localhost:8080';
export const TICKETING_URL =
  process.env.TICKETING_URL ?? 'http://localhost:8081';
export const BILLING_URL = process.env.BILLING_URL ?? 'http://localhost:8082';
export const RABBITMQ_API_URL =
  process.env.RABBITMQ_API_URL ?? 'http://localhost:15672';

export type Persona = 'client' | 'client2' | 'promoter' | 'promoter2' | 'admin';

export interface TokenOptions {
  /** Seconds until it expires; negative gives an expired token */
  ttl?: number;
  /** Signed with a key the gateway does not publish */
  untrusted?: boolean;
}

const tokens = new Map<string, string>();

/** A token for a test user, from the local gateway (cached). */
export async function tokenFor(
  persona: Persona,
  options: TokenOptions = {},
): Promise<string> {
  const query = new URLSearchParams({ persona });
  if (options.ttl !== undefined) query.set('ttl', String(options.ttl));
  if (options.untrusted) query.set('untrusted', 'true');
  const cacheKey = query.toString();
  const cached = tokens.get(cacheKey);
  if (cached) return cached;

  let response: Response;
  try {
    response = await fetch(`${GATEWAY_URL}/local/token?${query}`);
  } catch {
    throw new Error(
      `The local gateway does not answer at ${GATEWAY_URL}. Run: npm run local:up`,
    );
  }
  if (!response.ok) {
    throw new Error(`The local gateway answered ${response.status}`);
  }
  const { token } = (await response.json()) as { token: string };
  tokens.set(cacheKey, token);
  return token;
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  contentType: string;
}

export interface CallOptions {
  /** Test user whose token is sent; none sends no Authorization header */
  as?: Persona;
  /** A ready-made token instead of a persona's */
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Calls one of our services and reads the answer (JSON when it is JSON). */
export async function call<T = any>(
  method: string,
  url: string,
  options: CallOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...options.headers };
  const token =
    options.token ?? (options.as ? await tokenFor(options.as) : undefined);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('json')
    ? await response.json()
    : contentType.includes('pdf')
      ? Buffer.from(await response.arrayBuffer())
      : await response.text();
  return { status: response.status, body: body as T, contentType };
}

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms));

/** Repeats `attempt` until `done` accepts its result, or gives up. */
export async function waitFor<T>(
  attempt: () => Promise<T>,
  done: (result: T) => boolean,
  timeoutMs = 15_000,
  everyMs = 300,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let result = await attempt();
  while (!done(result) && Date.now() < deadline) {
    await sleep(everyMs);
    result = await attempt();
  }
  return result;
}

/** Reads `services/.env` (written by `npm run env:init`). */
export function readDotEnv(): Record<string, string> {
  const file = resolve(SERVICES_DIR, '.env');
  if (!existsSync(file)) {
    throw new Error('No services/.env yet. Run: npm run env:init');
  }
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return values;
}
