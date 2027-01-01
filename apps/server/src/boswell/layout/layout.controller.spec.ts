// BoswellOS layout (AGPL-3.0).
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../common/decorators/require-session-auth.decorator';
import { OAUTH_SCOPE_KEY } from '../../common/decorators/oauth-scope.decorator';
import { API_KEY_SCOPE_KEY } from '../../common/decorators/api-key-scope.decorator';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { LayoutController } from './layout.controller';
import { StartPageDto, UpdateLayoutDto } from './layout.dto';

const ID = '01a2b7de-8b2d-7e5e-9098-6f9a254abba6';
const ROUTES: Record<string, string> = { get: 'get', update: 'update', 'start-page': 'startPage' };

describe('LayoutController', () => {
  const proto: any = LayoutController.prototype;

  it('serves /layout, every route a POST, none opted in for API keys or OAuth', () => {
    expect(Reflect.getMetadata('path', LayoutController)).toBe('layout');
    for (const [route, method] of Object.entries(ROUTES)) {
      expect(Reflect.getMetadata('path', proto[method])).toBe(route);
      expect(Reflect.getMetadata('method', proto[method])).toBe(1);
      expect(Reflect.getMetadata(API_KEY_SCOPE_KEY, proto[method])).toBeUndefined();
      expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, proto[method])).toBeUndefined();
    }
  });

  it('refuses API keys, OAuth tokens and guests', () => {
    expect(Reflect.getMetadata('__guards__', LayoutController)).toEqual([JwtAuthGuard]);
    expect(Reflect.getMetadata(REQUIRE_SESSION_AUTH_KEY, LayoutController)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, LayoutController)).toBeUndefined();

    const guard = new (JwtAuthGuard as any)(
      {
        getAllAndOverride: (key: string) => (key === REQUIRE_SESSION_AUTH_KEY ? true : undefined),
        get: () => undefined,
      },
      { isCloud: () => false },
    );
    const ctx = { getHandler: () => proto.startPage, getClass: () => LayoutController } as any;
    for (const authType of [JwtType.API_KEY, JwtType.OAUTH_ACCESS, JwtType.GUEST_COLLAB]) {
      expect(() => guard.handleRequest(null, { authType }, null, ctx)).toThrow();
    }
    expect(guard.handleRequest(null, { authType: JwtType.ACCESS }, null, ctx)).toBeTruthy();
  });

  it('imports nothing from an ee folder', () => {
    for (const file of readdirSync(__dirname).filter((f) => !f.endsWith('.spec.ts'))) {
      expect(readFileSync(join(__dirname, file), 'utf8')).not.toMatch(/['"][^'"]*\/ee\//);
    }
  });
});

describe('what the routes accept', () => {
  const ok = async (cls: any, body: object) =>
    (await validate(plainToInstance(cls, body) as object)).length === 0;

  it('update: lists of up to 200 space ids and a yes or no', async () => {
    expect(await ok(UpdateLayoutDto, {})).toBe(true);
    expect(await ok(UpdateLayoutDto, { pinned: [ID], hidden: [], welcomeDismissed: true })).toBe(true);
    expect(await ok(UpdateLayoutDto, { pinned: Array(200).fill(ID) })).toBe(true);
    for (const bad of [
      { pinned: Array(201).fill(ID) },
      { hidden: Array(201).fill(ID) },
      { pinned: ['nope'] },
      { pinned: null },
      { hidden: ID },
      { welcomeDismissed: 'yes' },
    ]) {
      expect(await ok(UpdateLayoutDto, bad)).toBe(false);
    }
  });

  it('start page: a page id or null, never left out', async () => {
    expect(await ok(StartPageDto, { pageId: ID })).toBe(true);
    expect(await ok(StartPageDto, { pageId: null })).toBe(true);
    expect(await ok(StartPageDto, {})).toBe(false);
    expect(await ok(StartPageDto, { pageId: 'nope' })).toBe(false);
  });
});
