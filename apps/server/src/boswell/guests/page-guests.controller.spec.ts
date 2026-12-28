// BoswellOS page sharing (AGPL-3.0).
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../common/decorators/require-session-auth.decorator';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { PageGuestsController } from './page-guests.controller';
import { GuestController } from './guest.controller';
import { GuestGuard } from './guest.guard';

const guard = new JwtAuthGuard(new Reflector(), { isCloud: () => false } as any);
const ctxFor = (handler: (...args: any[]) => unknown) => ({ getHandler: () => handler, getClass: () => PageGuestsController }) as any;

const sessionUser = { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.ACCESS };
const apiKeyUser = { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.API_KEY, apiKey: { id: 'k', scopes: ['read', 'write'] } };
const oauthUser = { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.OAUTH_ACCESS, oauth: { grantId: 'g', scopes: ['read', 'write'] } };

const staffRoutes = ['list', 'add', 'update', 'remove', 'link', 'newLink', 'resend', 'contacts'] as const;

describe('staff guest routes', () => {
  it('are marked session-only at the class', () => {
    expect(Reflect.getMetadata(REQUIRE_SESSION_AUTH_KEY, PageGuestsController)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PageGuestsController)).toBeUndefined();
  });

  it.each(staffRoutes)('%s accepts a signed-in session', (route) => {
    const handler = PageGuestsController.prototype[route];
    expect(guard.handleRequest(null, sessionUser, null, ctxFor(handler))).toBe(sessionUser);
  });

  it.each(staffRoutes)('%s refuses an API key, even one that can write', (route) => {
    const handler = PageGuestsController.prototype[route];
    expect(() => guard.handleRequest(null, apiKeyUser, null, ctxFor(handler))).toThrow(ForbiddenException);
    expect(() => guard.handleRequest(null, apiKeyUser, null, ctxFor(handler))).toThrow('interactive user session');
  });

  it.each(staffRoutes)('%s refuses an OAuth token', (route) => {
    const handler = PageGuestsController.prototype[route];
    expect(() => guard.handleRequest(null, oauthUser, null, ctxFor(handler))).toThrow(ForbiddenException);
  });

  it('are all POST routes behind the ordinary guard', () => {
    expect(Reflect.getMetadata('__guards__', PageGuestsController)).toEqual([JwtAuthGuard]);
    for (const route of staffRoutes) {
      // 1 = RequestMethod.POST
      expect(Reflect.getMetadata('method', PageGuestsController.prototype[route])).toBe(1);
    }
  });
});

describe('guest routes', () => {
  it('never use the ordinary JWT guard, so a guest token is not read as a user', () => {
    expect(Reflect.getMetadata('__guards__', GuestController)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, GuestController)).toBe(true);
  });

  it('put the guest guard on every route except the three sign-in routes', () => {
    const open = ['start', 'code', 'verify'];
    const proto = GuestController.prototype as any;
    const handlers = Object.getOwnPropertyNames(proto).filter(
      (n) => n !== 'constructor' && Reflect.getMetadata('path', proto[n]) !== undefined,
    );
    expect(handlers.sort()).toEqual(
      ['code', 'collabToken', 'createComment', 'file', 'listComments', 'page', 'signOut', 'start', 'verify'].sort(),
    );
    for (const name of handlers) {
      const guards: any[] = Reflect.getMetadata('__guards__', proto[name]) ?? [];
      if (open.includes(name)) expect(guards).not.toContain(GuestGuard);
      else expect(guards).toContain(GuestGuard);
    }
  });

  it('throttle the three sign-in routes per address', () => {
    const proto = GuestController.prototype as any;
    for (const name of ['start', 'code', 'verify']) {
      expect(Reflect.getMetadata('THROTTLER:SKIPguest-auth', proto[name])).toBe(false);
      expect(Reflect.getMetadata('THROTTLER:SKIPauth', proto[name])).toBe(true);
    }
  });
});
