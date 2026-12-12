import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiProblem } from '../openapi/api-problem';

export const USER_ID_HEADER = 'x-user-id';
export const USER_ROLES_HEADER = 'x-user-roles';
export const SERVICE_NAME_HEADER = 'x-service-name';

export interface Caller {
  userId?: string;
  roles: string[];
  service?: string;
}

function header(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  const trimmed = first?.trim();
  return trimmed ? trimmed : undefined;
}

export function callerOf(req: Request): Caller {
  // The gateway sends roles comma-separated; a list rendered as `[a b]` is
  // accepted too.
  const roles = (header(req, USER_ROLES_HEADER) ?? '')
    .replace(/[[\]"]/g, '')
    .split(/[\s,]+/)
    .filter(Boolean);
  return {
    userId: header(req, USER_ID_HEADER),
    roles,
    service: header(req, SERVICE_NAME_HEADER),
  };
}

export interface AccessRule {
  roles?: string[];
  services?: string[];
}

const ACCESS_RULE = 'g3:access-rule';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule =
      this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
        context.getHandler(),
        context.getClass(),
      ]) ?? {};
    const caller = callerOf(context.switchToHttp().getRequest<Request>());
    if (caller.service && rule.services?.includes(caller.service)) {
      return true;
    }
    if (!caller.userId) {
      throw new UnauthorizedException('The request has no signed-in user');
    }
    const roles = rule.roles ?? [];
    if (roles.length > 0 && !roles.some((r) => caller.roles.includes(r))) {
      throw new ForbiddenException(`Requires the ${roles.join(' or ')} role`);
    }
    return true;
  }
}

export const Access = (rule: AccessRule = {}) =>
  applyDecorators(
    SetMetadata(ACCESS_RULE, rule),
    UseGuards(AccessGuard),
    ApiHeader({
      name: 'X-User-Id',
      description: "The user's id, set by the Gateway from the JWT",
      required: !rule.services?.length,
    }),
    ApiHeader({
      name: 'X-User-Roles',
      description: "The user's roles, comma-separated, set by the Gateway",
      required: false,
    }),
    ...(rule.services?.length
      ? [
          ApiHeader({
            name: 'X-Service-Name',
            description: `Another service calling directly: ${rule.services.join(', ')}`,
            required: false,
          }),
        ]
      : []),
    ApiProblem(401, 'No signed-in user'),
  );

export const CurrentCaller = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Caller =>
    callerOf(context.switchToHttp().getRequest<Request>()),
);
