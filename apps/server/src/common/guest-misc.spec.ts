// BoswellOS page sharing (AGPL-3.0). Small checks on the pieces the guest feature adds to shared code.
import * as names from '../integrations/throttle/throttler-names';
import { redactSensitiveUrl } from './helpers/utils';
import { JwtType } from '../core/auth/dto/jwt-payload';
import { JwtService } from '@nestjs/jwt';
import { TokenService } from '../core/auth/services/token.service';
import { JwtStrategy } from '../core/auth/strategies/jwt.strategy';
import { UnauthorizedException } from '@nestjs/common';
import { LogDriver } from '../integrations/mail/drivers/log.driver';

describe('named throttlers', () => {
  it('lists every one in ALL_NAMED_THROTTLERS_SKIPPED, guest sign-in included', () => {
    const all = Object.entries(names)
      .filter(([k, v]) => k.endsWith('_THROTTLER') && typeof v === 'string')
      .map(([, v]) => v as string);
    expect(all).toContain('guest-auth');
    expect(Object.keys(names.ALL_NAMED_THROTTLERS_SKIPPED).sort()).toEqual([...all].sort());
  });
});

describe('request logging', () => {
  const key = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF123_-xyz';
  const id = '0192a0b4-0000-7000-8000-000000000001';
  it('hides the link key in the page address', () => {
    expect(redactSensitiveUrl(`/guest/${id}/${key}`)).toBe(`/guest/${id}/[redacted]`);
    expect(redactSensitiveUrl(`/guest/${id}/${key}?x=1`)).toBe(`/guest/${id}/[redacted]?x=1`);
  });
  it('leaves the api and other pages alone', () => {
    expect(redactSensitiveUrl(`/api/guest/${id}/files/f/a.png`)).toBe(`/api/guest/${id}/files/f/a.png`);
    expect(redactSensitiveUrl('/api/pages/info')).toBe('/api/pages/info');
  });
});

describe('guest collaboration token', () => {
  const jwt = new JwtService({ secret: 'secret-secret-secret-secret-1234' });
  const env: any = { getAppSecret: () => 'secret-secret-secret-secret-1234' };
  const tokens = new TokenService(jwt, env);

  it('is accepted only as a guest token, never as a user collab token', async () => {
    const t = await tokens.generateGuestCollabToken({ sessionId: 's', grantId: 'g', pageId: 'p', workspaceId: 'w' });
    await expect(tokens.verifyJwt(t, JwtType.GUEST_COLLAB)).resolves.toMatchObject({ sessionId: 's', grantId: 'g', pageId: 'p', workspaceId: 'w', type: 'guest_collab' });
    await expect(tokens.verifyJwt(t, JwtType.COLLAB)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(tokens.verifyJwt(t, JwtType.ACCESS)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('has no subject and lasts ten minutes', async () => {
    const t = await tokens.generateGuestCollabToken({ sessionId: 's', grantId: 'g', pageId: 'p', workspaceId: 'w' });
    const p: any = jwt.decode(t);
    expect(p.sub).toBeUndefined();
    expect(p.exp - p.iat).toBe(600);
  });

  it('a user token is not accepted as a guest token', async () => {
    const t = await tokens.generateCollabToken({ id: 'u', deactivatedAt: null, deletedAt: null } as any, 'w');
    await expect(tokens.verifyJwt(t, JwtType.GUEST_COLLAB)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('is refused by the ordinary JWT strategy', async () => {
    const strategy = new JwtStrategy({} as any, {} as any, {} as any, {} as any, env, {} as any);
    await expect(
      strategy.validate({ raw: { workspaceId: 'w' } }, { workspaceId: 'w', sessionId: 's', grantId: 'g', pageId: 'p', type: 'guest_collab' } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('mail log driver', () => {
  it('does not write the body of a sensitive message', async () => {
    const driver = new LogDriver();
    const log = jest.spyOn((driver as any).logger, 'log').mockImplementation(() => undefined);
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      await driver.sendMail({ to: 'a@b.co', subject: 's', text: 'Your code is 123456', sensitive: true } as any);
      await driver.sendMail({ to: 'a@b.co', subject: 's', text: 'hello there' } as any);
    } finally {
      process.env.NODE_ENV = env;
    }
    expect(log.mock.calls[0][0]).not.toContain('123456');
    expect(log.mock.calls[1][0]).toContain('hello there');
  });
});
