import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { JwksTokenVerifier, rolesOf } from './jwks-token-verifier';

describe('rolesOf', () => {
  it('splits the comma-separated claim', () => {
    expect(rolesOf({ roles: 'client, promoter,' })).toEqual([
      'client',
      'promoter',
    ]);
  });

  it('accepts a list, and no claim at all', () => {
    expect(rolesOf({ roles: ['client'] })).toEqual(['client']);
    expect(rolesOf({})).toEqual([]);
  });
});

describe('JwksTokenVerifier', () => {
  const audience = 'dcn-event-platform';
  let server: Server;
  let gateway: string;
  let key: CryptoKey;
  let otherKey: CryptoKey;
  let verifier: JwksTokenVerifier;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    key = pair.privateKey;
    otherKey = (await generateKeyPair('RS256')).privateKey;
    const jwk = {
      ...(await exportJWK(pair.publicKey)),
      kid: 'k1',
      alg: 'RS256',
    };
    server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify(
          req.url === '/.well-known/jwks.json' ? { keys: [jwk] } : {},
        ),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    gateway = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    verifier = new JwksTokenVerifier(
      new ConfigService({ GATEWAY_URL: gateway, JWT_AUDIENCE: audience }),
    );
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  function token(
    overrides: {
      iss?: string;
      aud?: string;
      exp?: string;
      signWith?: CryptoKey;
    } = {},
  ): Promise<string> {
    return new SignJWT({ roles: 'client,promoter' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject('7d1f0c5e-0000-4000-8000-000000000001')
      .setIssuer(overrides.iss ?? gateway)
      .setAudience(overrides.aud ?? audience)
      .setIssuedAt()
      .setExpirationTime(overrides.exp ?? '1h')
      .sign(overrides.signWith ?? key);
  }

  it('returns the user and roles of a valid token', async () => {
    await expect(verifier.verify(await token())).resolves.toEqual({
      userId: '7d1f0c5e-0000-4000-8000-000000000001',
      roles: ['client', 'promoter'],
    });
  });

  it.each([
    ['another issuer', { iss: 'https://evil.example.org' }],
    ['another audience', { aud: 'someone-else' }],
    ['an expired token', { exp: '-1m' }],
  ])('refuses %s', async (_name, overrides) => {
    await expect(verifier.verify(await token(overrides))).rejects.toThrow();
  });

  it('refuses a token signed with another key', async () => {
    await expect(
      verifier.verify(await token({ signWith: otherKey })),
    ).rejects.toThrow();
  });
});
