// BoswellOS connectors (AGPL-3.0). The request interceptor: which routes it
// notes, who it names, and that it can never break a request.
import { of, throwError, lastValueFrom } from 'rxjs';
import { ChangeCaptureInterceptor, CAPTURE_ROUTES } from './change-capture.interceptor';
import { currentRequestActor } from './request-actor';
import { JwtType } from '../../core/auth/dto/jwt-payload';

const WS = '00000000-0000-4000-8000-000000000001';
const PG = '00000000-0000-4000-8000-000000000003';

function run(url: string, body: any, over: any = {}, result: any = { ok: true }) {
  const changes: any = { recordForPage: jest.fn() };
  const ic = new ChangeCaptureInterceptor(changes);
  const req = {
    method: 'POST',
    url,
    routeOptions: { url },
    body,
    user: { user: { id: 'u1', workspaceId: WS }, workspace: { id: WS } },
    ...over,
  };
  const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
  const out = lastValueFrom(ic.intercept(ctx, { handle: () => of(result) } as any));
  return { changes, out };
}

describe('ChangeCaptureInterceptor', () => {
  it.each([
    ['/api/pages/move', { pageId: PG, parentPageId: 'p2' }, 'page.moved', { parentPageId: 'p2' }],
    ['/api/pages/move-to-space', { pageId: PG, spaceId: 's2' }, 'page.moved', { toSpaceId: 's2' }],
    ['/api/pages/delete', { pageId: PG }, 'page.trashed', null],
    ['/api/pages/restore', { pageId: PG }, 'page.restored', null],
  ])('%s is noted as %s with the actor', async (url, body, kind, detail) => {
    const { changes, out } = run(url, body);
    await out;
    expect(changes.recordForPage).toHaveBeenCalledWith(kind, PG, WS, 'u1', detail, { coalesce: undefined, actorIsBot: false });
  });

  it('a title edit is a coalesced page.updated', async () => {
    const { changes, out } = run('/api/pages/update', { pageId: PG, title: 'New' });
    await out;
    expect(changes.recordForPage).toHaveBeenCalledWith('page.updated', PG, WS, 'u1', null, { coalesce: true, actorIsBot: false });
  });

  it('a new comment records the comment id but never its text', async () => {
    const { changes, out } = run('/api/comments/create', { pageId: PG, content: 'secret words' }, {}, { data: { id: 'c-1' } });
    await out;
    const call = changes.recordForPage.mock.calls[0];
    expect(call[0]).toBe('comment.created');
    expect(call[4]).toEqual({ commentId: 'c-1' });
    expect(JSON.stringify(call)).not.toMatch(/secret/);
  });

  it('a REST content update (how bots edit pages) is noted at once, as the bot, with no wait for the editor save', async () => {
    const { changes, out } = run('/api/pages/update', { pageId: PG, content: '# hi', operation: 'append', format: 'markdown' }, { user: { user: { id: 'bot1', workspaceId: WS }, workspace: { id: WS }, authType: JwtType.API_KEY } });
    await out;
    expect(changes.recordForPage).toHaveBeenCalledWith('page.updated', PG, WS, 'bot1', null, { coalesce: true, actorIsBot: true });
  });

  it('actor_is_bot comes from how the request signed in: API key is a bot, a session is not, for every captured route', async () => {
    for (const url of Object.keys(CAPTURE_ROUTES).map((r) => `/api${r}`)) {
      const key = run(url, { pageId: PG }, { user: { user: { id: 'bot1', workspaceId: WS }, workspace: { id: WS }, authType: JwtType.API_KEY } });
      await key.out;
      expect(key.changes.recordForPage.mock.calls[0][5].actorIsBot).toBe(true);
      const person = run(url, { pageId: PG }, { user: { user: { id: 'u1', workspaceId: WS }, workspace: { id: WS }, authType: JwtType.ACCESS } });
      await person.out;
      expect(person.changes.recordForPage.mock.calls[0][5].actorIsBot).toBe(false);
    }
  });

  it('the handler runs inside the request actor, so a page created by it knows who made it', async () => {
    const changes: any = { recordForPage: jest.fn() };
    const ic = new ChangeCaptureInterceptor(changes);
    const req = { method: 'POST', routeOptions: { url: '/api/pages/create' }, body: {}, user: { user: { id: 'bot1', workspaceId: WS }, workspace: { id: WS }, authType: JwtType.API_KEY } };
    const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
    let seen: any;
    await lastValueFrom(ic.intercept(ctx, { handle: () => { seen = currentRequestActor(); return of('ok'); } } as any));
    expect(seen).toEqual({ userId: 'bot1', isBot: true });
    expect(currentRequestActor()).toBeUndefined();
  });

  it('a permanent delete is not noted (nothing is left to point at)', async () => {
    const { changes, out } = run('/api/pages/delete', { pageId: PG, permanentlyDelete: true });
    await out;
    expect(changes.recordForPage).not.toHaveBeenCalled();
  });

  it('other routes, other methods and anonymous requests are ignored', async () => {
    for (const [url, over] of [
      ['/api/pages/info', {}],
      ['/api/pages/move', { method: 'GET' }],
      ['/api/pages/move', { user: undefined }],
    ] as any[]) {
      const { changes, out } = run(url, { pageId: PG }, over);
      await out;
      expect(changes.recordForPage).not.toHaveBeenCalled();
    }
  });

  it('a failed request is not noted, and the error still reaches the caller', async () => {
    const changes: any = { recordForPage: jest.fn() };
    const ic = new ChangeCaptureInterceptor(changes);
    const req = { method: 'POST', routeOptions: { url: '/api/pages/move' }, body: { pageId: PG }, user: { user: { id: 'u1' }, workspace: { id: WS } } };
    const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
    await expect(lastValueFrom(ic.intercept(ctx, { handle: () => throwError(() => new Error('nope')) } as any))).rejects.toThrow('nope');
    expect(changes.recordForPage).not.toHaveBeenCalled();
  });

  it('a change log that throws never breaks the response', async () => {
    const changes: any = { recordForPage: jest.fn(() => { throw new Error('boom'); }) };
    const ic = new ChangeCaptureInterceptor(changes);
    const req = { method: 'POST', routeOptions: { url: '/api/pages/move' }, body: { pageId: PG }, user: { user: { id: 'u1' }, workspace: { id: WS } } };
    const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
    await expect(lastValueFrom(ic.intercept(ctx, { handle: () => of('fine') } as any))).resolves.toBe('fine');
  });

  it('only page and comment routes are captured', () => {
    expect(Object.keys(CAPTURE_ROUTES).sort()).toEqual(['/comments/create', '/pages/delete', '/pages/move', '/pages/move-to-space', '/pages/restore', '/pages/update']);
  });
});
