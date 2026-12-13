import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import {
  AccessGuard,
  type AccessRule,
  type Caller,
  markInternal,
  type TokenVerifier,
} from './access';

const client: Caller = { userId: 'u-1', roles: ['client'] };
const promoter: Caller = { userId: 'u-2', roles: ['client', 'promoter'] };

/** Accepts the tokens `client` and `promoter`, refuses any other. */
const verifier: TokenVerifier = {
  verify: (token) => {
    const caller = { client, promoter }[token];
    return caller
      ? Promise.resolve(caller)
      : Promise.reject(new Error('bad token'));
  },
};

function context(
  headers: Record<string, string>,
  internal = false,
): {
  context: ExecutionContext;
  request: Request & { caller?: Caller };
} {
  const request = { headers } as unknown as Request;
  if (internal) markInternal(request);
  return {
    request,
    context: {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext,
  };
}

function guard(rule?: AccessRule): AccessGuard {
  const reflector = {
    getAllAndOverride: () => rule,
  } as unknown as Reflector;
  return new AccessGuard(reflector, verifier);
}

describe('AccessGuard', () => {
  it('refuses a request without a token with 401', async () => {
    await expect(guard().canActivate(context({}).context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('refuses a token that does not verify with 401', async () => {
    await expect(
      guard().canActivate(context({ authorization: 'Bearer forged' }).context),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('ignores identity headers without a token', async () => {
    await expect(
      guard().canActivate(
        context({ 'x-user-id': 'u-1', 'x-user-roles': 'admin' }).context,
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('lets a valid token through and keeps its caller', async () => {
    const { context: ctx, request } = context({
      authorization: 'Bearer client',
    });
    await expect(guard().canActivate(ctx)).resolves.toBe(true);
    expect(request.caller).toEqual(client);
  });

  it('refuses a caller without the role with 403', async () => {
    await expect(
      guard({ roles: ['promoter'] }).canActivate(
        context({ authorization: 'Bearer client' }).context,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lets a caller with one of the roles through', async () => {
    await expect(
      guard({ roles: ['admin', 'promoter'] }).canActivate(
        context({ authorization: 'bearer promoter' }).context,
      ),
    ).resolves.toBe(true);
  });

  describe('service calls', () => {
    const rule: AccessRule = { roles: ['promoter'], services: ['events'] };

    it('lets a named service in on the internal listener', async () => {
      const { context: ctx, request } = context(
        { 'x-service-name': 'events' },
        true,
      );
      await expect(guard(rule).canActivate(ctx)).resolves.toBe(true);
      expect(request.caller).toEqual({
        userId: '',
        roles: [],
        service: 'events',
      });
    });

    it('ignores X-Service-Name on the public listener', async () => {
      await expect(
        guard(rule).canActivate(
          context({ 'x-service-name': 'events' }).context,
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('refuses a service the rule does not name', async () => {
      await expect(
        guard(rule).canActivate(
          context({ 'x-service-name': 'reviews' }, true).context,
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('still takes a token on the internal listener', async () => {
      await expect(
        guard(rule).canActivate(
          context({ authorization: 'Bearer promoter' }, true).context,
        ),
      ).resolves.toBe(true);
    });
  });
});
