// BoswellOS page templates (AGPL-3.0).
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../common/decorators/require-session-auth.decorator';
import { OAUTH_SCOPE_KEY } from '../../common/decorators/oauth-scope.decorator';
import { API_KEY_SCOPE_KEY } from '../../common/decorators/api-key-scope.decorator';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { UserThrottlerGuard } from '../../integrations/throttle/user-throttler.guard';
import { TEMPLATE_USE_THROTTLER } from '../../integrations/throttle/throttler-names';
import { TemplatesController } from './templates.controller';

const ROUTES = ['list', 'get', 'save-page', 'update', 'replace', 'delete', 'use', 'apply'];
const METHOD_BY_ROUTE: Record<string, string> = {
  list: 'list', get: 'get', 'save-page': 'savePage', update: 'update', replace: 'replace',
  delete: 'remove', use: 'use', apply: 'apply',
};

describe('TemplatesController', () => {
  const proto: any = TemplatesController.prototype;

  it('serves /page-templates, every route a POST', () => {
    expect(Reflect.getMetadata('path', TemplatesController)).toBe('page-templates');
    for (const route of ROUTES) {
      const handler = proto[METHOD_BY_ROUTE[route]];
      expect(Reflect.getMetadata('path', handler)).toBe(route);
      expect(Reflect.getMetadata('method', handler)).toBe(1);
    }
  });

  it('needs a signed-in session: API keys and OAuth tokens are refused, nothing is public', () => {
    expect(Reflect.getMetadata('__guards__', TemplatesController)).toEqual([JwtAuthGuard]);
    expect(Reflect.getMetadata(REQUIRE_SESSION_AUTH_KEY, TemplatesController)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, TemplatesController)).toBeUndefined();

    const guard = new (JwtAuthGuard as any)({ getAllAndOverride: (key: string) => (key === REQUIRE_SESSION_AUTH_KEY ? true : undefined), get: () => undefined }, { isCloud: () => false });
    const ctx = { getHandler: () => proto.list, getClass: () => TemplatesController } as any;
    for (const authType of [JwtType.API_KEY, JwtType.OAUTH_ACCESS, JwtType.GUEST_COLLAB]) {
      expect(() => guard.handleRequest(null, { authType }, null, ctx)).toThrow();
    }
    expect(guard.handleRequest(null, { authType: JwtType.ACCESS }, null, ctx)).toBeTruthy();
  });

  it('does not opt any route into the API-key or OAuth read lists', () => {
    for (const route of ROUTES) {
      const handler = proto[METHOD_BY_ROUTE[route]];
      expect(Reflect.getMetadata(API_KEY_SCOPE_KEY, handler)).toBeUndefined();
      expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, handler)).toBeUndefined();
    }
  });

  it('throttles /use with TEMPLATE_USE and leaves the rest alone', () => {
    expect(Reflect.getMetadata('__guards__', proto.use)).toEqual([UserThrottlerGuard]);
    expect(Reflect.getMetadata(`THROTTLER:LIMIT${TEMPLATE_USE_THROTTLER}`, proto.use)).toBe(20);
    expect(Reflect.getMetadata(`THROTTLER:SKIP${TEMPLATE_USE_THROTTLER}`, proto.use)).toBe(false);
    expect(Reflect.getMetadata('__guards__', proto.list)).toBeUndefined();
  });
});

describe('the templates folder', () => {
  it('imports nothing from an ee folder and never calls the licence check', () => {
    for (const file of readdirSync(__dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))) {
      const text = readFileSync(join(__dirname, file), 'utf8');
      expect(text).not.toMatch(/from\s+['"][^'"]*\/ee\//);
      expect(text).not.toMatch(/require\([^)]*\/ee\//);
      expect(text).not.toMatch(/licenseCheck|Feature\.TEMPLATES|allowMemberTemplates|deleteTemplate/);
      expect(text.startsWith('// BoswellOS page templates (AGPL-3.0).')).toBe(true);
    }
  });
});
