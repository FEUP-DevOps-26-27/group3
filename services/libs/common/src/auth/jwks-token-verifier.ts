import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { Caller, TokenVerifier } from './access';

/** Reads the `roles` claim, sent comma-separated, e.g. `client,promoter`. */
export function rolesOf(payload: JWTPayload): string[] {
  const claim = payload.roles;
  const list = Array.isArray(claim)
    ? claim.map(String)
    : typeof claim === 'string'
      ? claim.split(',')
      : [];
  return list.map((role) => role.trim()).filter(Boolean);
}

/**
 * Verifies the tokens the Users service (Group 4) signs: RS256, with the keys
 * published at `<GATEWAY_URL>/.well-known/jwks.json`, and the expected issuer
 * and audience. jose caches the keys and fetches them again when a token
 * names a key it does not know, so a key rotation needs no restart.
 */
@Injectable()
export class JwksTokenVerifier implements TokenVerifier {
  private readonly keys: ReturnType<typeof createRemoteJWKSet>;
  private readonly issuer: string;
  private readonly audience: string;

  constructor(config: ConfigService) {
    const gateway = config.getOrThrow<string>('GATEWAY_URL').replace(/\/$/, '');
    this.keys = createRemoteJWKSet(new URL(`${gateway}/.well-known/jwks.json`));
    this.issuer = config.get<string>('JWT_ISSUER') ?? gateway;
    this.audience = config.getOrThrow<string>('JWT_AUDIENCE');
  }

  async verify(token: string): Promise<Caller> {
    const { payload } = await jwtVerify(token, this.keys, {
      issuer: this.issuer,
      audience: this.audience,
      algorithms: ['RS256'],
    });
    if (!payload.sub) {
      throw new Error('The token has no subject');
    }
    return { userId: payload.sub, roles: rolesOf(payload) };
  }
}
