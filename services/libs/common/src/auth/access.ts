import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiProblem } from '../openapi/api-problem';

/** Who is calling, as the verified token says. */
export interface Caller {
  /** The token's `sub`: the user's id */
  userId: string;
  roles: string[];
}

/** Checks a token and returns its caller, or throws if it is not valid. */
export interface TokenVerifier {
  verify(token: string): Promise<Caller>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

/** Name of the bearer scheme in the OpenAPI document. */
export const BEARER_AUTH = 'bearer';

export interface AccessRule {
  /** The caller needs at least one of these roles */
  roles?: string[];
}

const ACCESS_RULE = 'g3:access-rule';

type RequestWithCaller = Request & { caller?: Caller };

function bearerToken(req: Request): string | undefined {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '');
  return match?.[1];
}

/**
 * Lets a request through only with a valid token from the Gateway, and, if
 * the rule names roles, only for a caller with one of them. Headers such as
 * `X-User-Id` are ignored: anyone can send them.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule =
      this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
        context.getHandler(),
        context.getClass(),
      ]) ?? {};
    const req = context.switchToHttp().getRequest<RequestWithCaller>();
    const token = bearerToken(req);
    if (!token) {
      throw new UnauthorizedException('The request has no bearer token');
    }
    let caller: Caller;
    try {
      caller = await this.verifier.verify(token);
    } catch {
      throw new UnauthorizedException('The token is not valid');
    }
    const roles = rule.roles ?? [];
    if (roles.length > 0 && !roles.some((r) => caller.roles.includes(r))) {
      throw new ForbiddenException(`Requires the ${roles.join(' or ')} role`);
    }
    req.caller = caller;
    return true;
  }
}

export const Access = (rule: AccessRule = {}) =>
  applyDecorators(
    SetMetadata(ACCESS_RULE, rule),
    UseGuards(AccessGuard),
    ApiBearerAuth(BEARER_AUTH),
    ApiProblem(401, 'No token, or the token is not valid'),
  );

/** The caller the guard verified. Use it only on routes with `@Access`. */
export const CurrentCaller = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Caller => {
    const caller = context
      .switchToHttp()
      .getRequest<RequestWithCaller>().caller;
    if (!caller) {
      throw new Error('@CurrentCaller() used on a route without @Access()');
    }
    return caller;
  },
);
