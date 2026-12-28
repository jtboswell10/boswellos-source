// BoswellOS two-step sign-in (AGPL-3.0).
// No way to a session may skip the second step: login, the pending token,
// the other places a session is made, API keys, and the routes themselves.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../../core/auth/services/auth.service';
import { AuthController } from '../../core/auth/auth.controller';
import { JwtStrategy } from '../../core/auth/strategies/jwt.strategy';
import { TokenService } from '../../core/auth/services/token.service';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { REQUIRE_SESSION_AUTH_KEY } from '../../common/decorators/require-session-auth.decorator';
import { hashPassword } from '../../common/helpers';
import { TwoStepController } from './two-step.controller';
import { TWO_STEP_COOKIE } from './two-step.constants';

const SECRET = 'test-secret';
const WS = { id: 'w1' } as any;

function buildAuth(opts: { twoStep: boolean }) {
  const password = 'correct horse';
  let hash: string;
  const user: any = { id: 'u1', email: 'ann@example.com', workspaceId: 'w1', emailVerifiedAt: new Date(), lastLoginAt: null };
  const sessions = { createSessionAndToken: jest.fn(async () => 'access-token') };
  const users = {
    findByEmail: jest.fn(async () => ({ ...user, password: hash })),
    updateLastLogin: jest.fn(),
    findById: jest.fn(),
  };
  const audit = { log: jest.fn(), setActorId: jest.fn() };
  const db = {
    selectFrom: () => ({
      select: () => ({
        where: () => ({
          executeTakeFirst: async () => (opts.twoStep ? { isEnabled: true } : undefined),
        }),
      }),
    }),
  };
  const service = new AuthService(
    {} as any, {} as any, sessions as any, {} as any, users as any, {} as any, {} as any, {} as any,
    { isCloud: () => false, getAppSecret: () => SECRET } as any,
    {} as any, db as any, audit as any, {} as any,
  );
  return {
    service, sessions, users, audit, password,
    init: async () => void (hash = await hashPassword(password)),
  };
}

describe('login with two-step on', () => {
  it('gives no session, no last-login update and no sign-in log after the password', async () => {
    const a = buildAuth({ twoStep: true });
    await a.init();
    const out = await a.service.login({ email: 'ann@example.com', password: a.password }, 'w1');
    expect(out).toMatchObject({ twoStepNeeded: true });
    expect(out).not.toHaveProperty('authToken');
    expect(a.sessions.createSessionAndToken).not.toHaveBeenCalled();
    expect(a.users.updateLastLogin).not.toHaveBeenCalled();
    expect(a.audit.log).not.toHaveBeenCalled();
  });

  it('still refuses a wrong password the usual way', async () => {
    const a = buildAuth({ twoStep: true });
    await a.init();
    await expect(a.service.login({ email: 'ann@example.com', password: 'nope' }, 'w1')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('is unchanged when it is off', async () => {
    const a = buildAuth({ twoStep: false });
    await a.init();
    expect(await a.service.login({ email: 'ann@example.com', password: a.password }, 'w1')).toEqual({
      twoStepNeeded: false,
      authToken: 'access-token',
    });
    expect(a.users.updateLastLogin).toHaveBeenCalled();
  });
});

describe('the login route', () => {
  function build(result: any) {
    const res = { setCookie: jest.fn(), clearCookie: jest.fn() };
    const authService = { login: jest.fn(async () => result) };
    const tokens = { generateMfaToken: jest.fn(async () => 'pending-token') };
    const env = { isHttps: () => true, getCookieExpiresIn: () => new Date(Date.now() + 1e6) };
    const controller = new AuthController(authService as any, {} as any, env as any, {} as any, tokens as any, {} as any);
    return { controller, res, tokens };
  }

  it('with two-step on sets only the pending cookie, never authToken, and says so', async () => {
    const { controller, res, tokens } = build({ twoStepNeeded: true, user: { id: 'u1' } });
    const out = await controller.login(WS, res as any, { email: 'a@b.co', password: 'x' });
    expect(out).toEqual({ userHasMfa: true });
    expect(tokens.generateMfaToken).toHaveBeenCalledWith({ id: 'u1' }, 'w1');
    expect(res.setCookie).toHaveBeenCalledTimes(1);
    const [name, value, options] = res.setCookie.mock.calls[0] as any[];
    expect(name).toBe(TWO_STEP_COOKIE);
    expect(name).not.toBe('authToken');
    expect(value).toBe('pending-token');
    expect(options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/api/two-step', secure: true });
    const lifetime = options.expires.getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(4 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(5 * 60_000);
  });

  it('with it off sets authToken as before', async () => {
    const { controller, res } = build({ twoStepNeeded: false, authToken: 'access-token' });
    await controller.login(WS, res as any, { email: 'a@b.co', password: 'x' });
    expect(res.setCookie.mock.calls[0][0]).toBe('authToken');
  });
});

describe('the pending token is not a session', () => {
  const jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '5m', issuer: 'Docmost' } });
  const tokens = new TokenService(jwt, { getAppSecret: () => SECRET } as any);
  const pendingPayload = { sub: 'u1', workspaceId: 'w1', type: JwtType.MFA_TOKEN };

  it('the strategy behind authToken refuses it, before touching any user or session', async () => {
    const repo = { findById: jest.fn() };
    const sessionRepo = { findActiveById: jest.fn() };
    const strategy = new JwtStrategy(
      repo as any, repo as any, sessionRepo as any, {} as any,
      { getAppSecret: () => SECRET } as any, {} as any,
    );
    await expect(strategy.validate({ raw: {} }, pendingPayload as any)).rejects.toThrow(UnauthorizedException);
    expect(repo.findById).not.toHaveBeenCalled();
    expect(sessionRepo.findActiveById).not.toHaveBeenCalled();
  });

  it('the websocket (access type) and collaboration (collab type) checks refuse it', async () => {
    const pending = jwt.sign(pendingPayload);
    await expect(tokens.verifyJwt(pending, JwtType.ACCESS)).rejects.toThrow(UnauthorizedException);
    await expect(tokens.verifyJwt(pending, JwtType.COLLAB)).rejects.toThrow(UnauthorizedException);
    await expect(tokens.verifyJwt(pending, JwtType.MFA_TOKEN)).resolves.toMatchObject({ sub: 'u1' });
  });

  it('the pending cookie has a name the session strategy never reads', () => {
    const source = readFileSync(join(__dirname, '../../core/auth/strategies/jwt.strategy.ts'), 'utf8');
    expect(source).toContain('req.cookies?.authToken');
    expect(source).not.toContain(TWO_STEP_COOKIE);
    const gateway = readFileSync(join(__dirname, '../../ws/ws.gateway.ts'), 'utf8');
    expect(gateway).not.toContain(TWO_STEP_COOKIE);
  });
});

describe('every other way to get a session', () => {
  const SRC = join(__dirname, '../..');
  function callers(): string[] {
    const hits: string[] = [];
    for (const f of readdirSync(SRC, { recursive: true }).map(String)) {
      if (!f.endsWith('.ts') || f.endsWith('.spec.ts') || f.startsWith('ee/') || f.includes('/ee/')) continue;
      const text = readFileSync(join(SRC, f), 'utf8');
      const n = (text.match(/\.createSessionAndToken\(/g) ?? []).length;
      if (n) hits.push(`${f} x${n}`);
    }
    return hits.sort();
  }

  // Reviewed 2026-12-27. A new entry here needs a second step (or a reason it cannot have one).
  it('the places that make a session are the reviewed ones', () => {
    expect(callers()).toEqual([
      // the second step itself
      'boswell/two-step/two-step.service.ts x1',
      // login (no session when two-step is on), register, setup, password reset (asks for a new sign-in when on)
      'core/auth/services/auth.service.ts x4',
      // a brand new user from an invitation: cannot have two-step yet
      'core/workspace/services/workspace-invitation.service.ts x1',
    ]);
  });

  it('password reset asks for a new sign-in instead of a session when two-step is on', async () => {
    const make = (mfa: any) => {
      const sessions = { createSessionAndToken: jest.fn(async () => 'access-token') };
      const user = { id: 'u1', workspaceId: 'w1', email: 'a@b.co', mfa };
      const service = new AuthService(
        {} as any, {} as any, sessions as any,
        { deleteByUserId: jest.fn() } as any,
        { findById: jest.fn(async () => user), updateUser: jest.fn() } as any,
        { findById: jest.fn(async () => ({ type: 'forgot-password', expiresAt: new Date(Date.now() + 1e5), userId: 'u1' })) } as any,
        { sendToQueue: jest.fn() } as any, {} as any,
        { isCloud: () => false } as any,
        { emitAsync: jest.fn() } as any,
        { transaction: () => ({ execute: async (fn: any) => fn({ deleteFrom: () => ({ where: () => ({ where: () => ({ execute: async () => undefined }) }) }) }) }) } as any,
        { log: jest.fn(), setActorId: jest.fn() } as any,
        { disconnectUser: jest.fn() } as any,
      );
      return { service, sessions };
    };
    const on = make({ isEnabled: true });
    expect(await on.service.passwordReset({ token: 't', newPassword: 'a-long-password' } as any, WS)).toEqual({ requiresLogin: true });
    expect(on.sessions.createSessionAndToken).not.toHaveBeenCalled();
  });
});

describe('the two-step routes are session only', () => {
  const proto = TwoStepController.prototype as any;
  const routes = ['status', 'start', 'enable', 'recoveryCodes', 'disable'];

  it('each signed-in route has the JWT guard and the session-only tag', () => {
    const reflector = new Reflector();
    for (const name of routes) {
      const guards: any[] = Reflect.getMetadata('__guards__', proto[name]) ?? [];
      expect(guards).toContain(JwtAuthGuard);
      expect(reflector.get(REQUIRE_SESSION_AUTH_KEY, proto[name])).toBe(true);
    }
  });

  it('every route in the controller is POST, and only verify lacks the session guard', () => {
    const names = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(names.sort()).toEqual([...routes, 'verify'].sort());
    for (const n of names) expect(Reflect.getMetadata('method', proto[n])).toBe(1); // RequestMethod.POST
    expect(Reflect.getMetadata('__guards__', proto.verify)).toBeUndefined();
  });

  it('an API key (any scope) and an OAuth token are refused by the guard on those routes', () => {
    const reflector = new Reflector();
    const guard = new JwtAuthGuard(reflector, { isCloud: () => false } as any);
    for (const name of routes) {
      const ctx: any = { getHandler: () => proto[name], getClass: () => TwoStepController };
      for (const user of [
        { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.API_KEY, apiKey: { id: 'k', scopes: ['read', 'write'] } },
        { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.OAUTH_ACCESS, oauth: { scopes: ['write'] } },
      ]) {
        expect(() => guard.handleRequest(null, user, null, ctx)).toThrow(ForbiddenException);
      }
      const session = { user: { id: 'u' }, workspace: { id: 'w' }, authType: JwtType.ACCESS };
      expect(guard.handleRequest(null, session, null, ctx)).toBe(session);
    }
  });

  it('the auth throttler applies to every route but the status line', () => {
    const classSkip = Reflect.getMetadata('THROTTLER:SKIPauth', TwoStepController);
    expect(classSkip).toBe(false);
    expect(Reflect.getMetadata('THROTTLER:SKIPauth', proto.status)).toBe(true);
  });
});

describe('verify route', () => {
  it('sets authToken, clears the pending cookie, and returns nothing', async () => {
    const service = { verify: jest.fn(async () => 'access-token') };
    const env = { isHttps: () => true, getCookieExpiresIn: () => new Date(Date.now() + 1e6) };
    const controller = new TwoStepController(service as any, env as any);
    const res = { setCookie: jest.fn(), clearCookie: jest.fn() };
    const out = await controller.verify(WS, { code: '123456' }, { cookies: { [TWO_STEP_COOKIE]: 'pending' } } as any, res as any);
    expect(out).toBeUndefined();
    expect(service.verify).toHaveBeenCalledWith(WS, 'pending', '123456');
    expect(res.setCookie).toHaveBeenCalledWith('authToken', 'access-token', expect.objectContaining({ httpOnly: true, path: '/', sameSite: 'lax' }));
    expect(res.clearCookie).toHaveBeenCalledWith(TWO_STEP_COOKIE, { path: '/api/two-step' });
  });

  it('sets no cookie at all when the code is wrong', async () => {
    const service = { verify: jest.fn(async () => { throw new UnauthorizedException(); }) };
    const controller = new TwoStepController(service as any, {} as any);
    const res = { setCookie: jest.fn(), clearCookie: jest.fn() };
    await expect(controller.verify(WS, { code: '1' }, { cookies: {} } as any, res as any)).rejects.toThrow();
    expect(res.setCookie).not.toHaveBeenCalled();
    expect(res.clearCookie).not.toHaveBeenCalled();
  });
});
