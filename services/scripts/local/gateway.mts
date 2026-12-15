// Local stand-in for Group 4's API Gateway, for testing without them.
// Started only by docker-compose.local.yml; never part of a deployment.
//
// It does the one thing our services need from the real gateway: publish the
// public key that signs the tokens, at /.well-known/jwks.json. It also signs
// tokens for a few fixed test users, at /local/token. The key pair is made in
// memory at every start, so a restart invalidates the old tokens (the
// services fetch the new key by themselves).
//
// No dependencies: only node:crypto and node:http.

import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';

if (process.env.NODE_ENV === 'production') {
  console.error(
    'The local gateway signs any token you ask for: not in production.',
  );
  process.exit(1);
}

const PORT = Number(process.env.PORT ?? 8080);
const ISSUER = process.env.JWT_ISSUER ?? 'http://localhost:8080';
const AUDIENCE = process.env.JWT_AUDIENCE ?? 'dcn-event-platform';
const DEFAULT_TTL_SECONDS = 3600;

/** Test users. Roles go comma-separated, as Group 4's tokens send them. */
const PERSONAS: Record<string, { sub: string; roles: string }> = {
  client: { sub: 'local-client-1', roles: 'client' },
  client2: { sub: 'local-client-2', roles: 'client' },
  promoter: { sub: 'local-promoter-1', roles: 'client,promoter' },
  promoter2: { sub: 'local-promoter-2', roles: 'client,promoter' },
  admin: { sub: 'local-admin-1', roles: 'admin' },
};

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicJwk = publicKey.export({ format: 'jwk' });
const kid = createHash('sha256')
  .update(
    JSON.stringify({ e: publicJwk.e, kty: publicJwk.kty, n: publicJwk.n }),
  )
  .digest('base64url')
  .slice(0, 16);
const jwks = { keys: [{ ...publicJwk, kid, alg: 'RS256', use: 'sig' }] };
/** Signs tokens the JWKS does not trust, to show that they are refused. */
const untrustedKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
}).privateKey;

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A JWT signed with RS256 (RSA + SHA-256), like Group 4's. */
function signToken(
  key: KeyObject,
  keyId: string,
  sub: string,
  roles: string,
  ttlSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: keyId };
  const payload = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub,
    roles,
    iat: now,
    exp: now + ttlSeconds,
    jti: randomUUID(),
  };
  const unsigned = `${base64url(header)}.${base64url(payload)}`;
  const signature = sign('sha256', Buffer.from(unsigned), key);
  return `${unsigned}.${signature.toString('base64url')}`;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  if (req.method !== 'GET') {
    send(res, 405, { error: 'GET only' });
    return;
  }
  switch (url.pathname) {
    case '/.well-known/jwks.json':
      send(res, 200, jwks);
      return;
    case '/health':
      send(res, 200, { status: 'UP' });
      return;
    case '/local/token': {
      const name = url.searchParams.get('persona') ?? 'client';
      const persona = PERSONAS[name];
      const sub = url.searchParams.get('sub') ?? persona?.sub;
      const roles = url.searchParams.get('roles') ?? persona?.roles;
      if (!sub || roles === undefined) {
        send(res, 400, {
          error: `Unknown persona "${name}"`,
          personas: Object.keys(PERSONAS),
        });
        return;
      }
      const ttl = Number(url.searchParams.get('ttl') ?? DEFAULT_TTL_SECONDS);
      if (!Number.isInteger(ttl)) {
        send(res, 400, { error: 'ttl must be a whole number of seconds' });
        return;
      }
      const untrusted = url.searchParams.get('untrusted') === 'true';
      console.log(
        `token for ${sub} (${roles}), ttl ${ttl}s${untrusted ? ', untrusted key' : ''}`,
      );
      send(res, 200, {
        token: untrusted
          ? signToken(untrustedKey, 'untrusted', sub, roles, ttl)
          : signToken(privateKey, kid, sub, roles, ttl),
        sub,
        roles,
      });
      return;
    }
    default:
      send(res, 404, { error: 'Not found' });
  }
}).listen(PORT, () => {
  console.log(
    `Local gateway on :${PORT}, issuer ${ISSUER}, audience ${AUDIENCE}, key ${kid}`,
  );
});
