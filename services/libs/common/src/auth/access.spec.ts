import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AccessGuard, type AccessRule, callerOf } from './access';

function request(headers: Record<string, string>): Request {
  return { headers } as unknown as Request;
}

function context(headers: Record<string, string>): ExecutionContext {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request(headers) }),
  } as unknown as ExecutionContext;
}

function guard(rule?: AccessRule): AccessGuard {
  const reflector = {
    getAllAndOverride: () => rule,
  } as unknown as Reflector;
  return new AccessGuard(reflector);
}

describe('callerOf', () => {
  it('reads the user, roles and service', () => {
    expect(
      callerOf(
        request({
          'x-user-id': ' u-1 ',
          'x-user-roles': 'client, promoter',
          'x-service-name': 'events',
        }),
      ),
    ).toEqual({
      userId: 'u-1',
      roles: ['client', 'promoter'],
      service: 'events',
    });
  });

  it('accepts roles rendered as a list', () => {
    expect(
      callerOf(request({ 'x-user-roles': '[client promoter]' })).roles,
    ).toEqual(['client', 'promoter']);
  });

  it('has no user without the header', () => {
    expect(callerOf(request({}))).toEqual({
      userId: undefined,
      roles: [],
      service: undefined,
    });
  });
});

describe('AccessGuard', () => {
  it('refuses a request without a user with 401', () => {
    expect(() => guard().canActivate(context({}))).toThrow(
      UnauthorizedException,
    );
  });

  it('lets a signed-in user through', () => {
    expect(guard().canActivate(context({ 'x-user-id': 'u-1' }))).toBe(true);
  });

  it('refuses a user without the role with 403', () => {
    expect(() =>
      guard({ roles: ['promoter'] }).canActivate(
        context({ 'x-user-id': 'u-1', 'x-user-roles': 'client' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('lets a user with the role through', () => {
    expect(
      guard({ roles: ['promoter'] }).canActivate(
        context({ 'x-user-id': 'u-1', 'x-user-roles': 'promoter' }),
      ),
    ).toBe(true);
  });

  it('lets an allowed service through without a user', () => {
    expect(
      guard({ roles: ['promoter'], services: ['events'] }).canActivate(
        context({ 'x-service-name': 'events' }),
      ),
    ).toBe(true);
  });

  it('does not let another service through', () => {
    expect(() =>
      guard({ services: ['events'] }).canActivate(
        context({ 'x-service-name': 'places' }),
      ),
    ).toThrow(UnauthorizedException);
  });
});
