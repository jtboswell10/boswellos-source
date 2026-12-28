// BoswellOS page sharing (AGPL-3.0).
import { NotFoundException } from '@nestjs/common';
import { GuestGuard, GUEST_REQUEST_KEY } from './guest.guard';
import { hashSessionToken } from './guest.crypto';

const WS = '0192a0b4-0000-7000-8000-0000000000aa';
const GRANT_A = '0192a0b4-0000-7000-8000-00000000000a';
const GRANT_B = '0192a0b4-0000-7000-8000-00000000000b';
const TOKEN_A = 'token-for-grant-a-token-for-grant-a';

// A session belongs to one grant, like the database join does.
function fakeAccess() {
  const sessions = new Map([[hashSessionToken(TOKEN_A), { grantId: GRANT_A, sessionId: 'sess-a', role: 'comment', email: 'a@b.co', name: null, workspaceId: WS, pageId: 'page-a', spaceId: 'sp' }]]);
  return {
    findLiveBySessionHash: jest.fn(async (grantId: string, workspaceId: string, hash: string) => {
      const s = sessions.get(hash);
      return s && s.grantId === grantId && workspaceId === WS ? s : null;
    }),
  };
}

function ctxFor(req: any) {
  return { switchToHttp: () => ({ getRequest: () => req }) } as any;
}
const request = (grantId: string, cookie?: unknown, workspaceId: string | undefined = WS) => ({
  params: { grantId },
  cookies: cookie === undefined ? {} : { bosGuest: cookie },
  raw: { workspaceId },
});

async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e: any) {
    return e;
  }
  return null;
}

describe('GuestGuard', () => {
  it('lets a live session through and attaches the guest', async () => {
    const access = fakeAccess();
    const repo = { touchLastSeen: jest.fn(async () => undefined) };
    const guard = new GuestGuard(access as any, repo as any);
    const req: any = request(GRANT_A, TOKEN_A);
    await expect(guard.canActivate(ctxFor(req))).resolves.toBe(true);
    expect(req[GUEST_REQUEST_KEY]).toMatchObject({ grantId: GRANT_A, pageId: 'page-a', role: 'comment' });
    expect(repo.touchLastSeen).toHaveBeenCalledWith(GRANT_A);
  });

  it("the session of grant A does not work on grant B", async () => {
    const access = fakeAccess();
    const guard = new GuestGuard(access as any, { touchLastSeen: jest.fn() } as any);
    const err = await failure(guard.canActivate(ctxFor(request(GRANT_B, TOKEN_A))));
    expect(err).toBeInstanceOf(NotFoundException);
    // it asked about the grant in the URL, not the grant the session claims
    expect(access.findLiveBySessionHash).toHaveBeenCalledWith(GRANT_B, WS, hashSessionToken(TOKEN_A));
  });

  it('gives one and the same 404 for every kind of miss', async () => {
    const guard = new GuestGuard(fakeAccess() as any, { touchLastSeen: jest.fn() } as any);
    const misses = [
      request(GRANT_A), // no cookie
      request(GRANT_A, 'short'), // junk cookie
      request(GRANT_A, 'x'.repeat(500)),
      request(GRANT_A, ['a', 'b']),
      request(GRANT_A, 'unknown-token-unknown-token-unknown'),
      request('not-a-uuid', TOKEN_A),
      request("1' OR '1'='1", TOKEN_A),
      request(GRANT_B, TOKEN_A),
      request(GRANT_A, TOKEN_A, null as any), // no workspace
      request(GRANT_A, TOKEN_A, '0192a0b4-0000-7000-8000-0000000000bb'), // other workspace
    ];
    const errors = [];
    for (const r of misses) errors.push(await failure(guard.canActivate(ctxFor(r))));
    for (const e of errors) {
      expect(e).toBeInstanceOf(NotFoundException);
      expect(e.getResponse()).toEqual(errors[0].getResponse());
    }
  });

  it('does not query the database for an id that is not a uuid', async () => {
    const access = fakeAccess();
    const guard = new GuestGuard(access as any, { touchLastSeen: jest.fn() } as any);
    await failure(guard.canActivate(ctxFor(request('nope', TOKEN_A))));
    expect(access.findLiveBySessionHash).not.toHaveBeenCalled();
  });

  it('turns away a session once the database no longer finds it (revoked, role gone, page trashed)', async () => {
    const access = fakeAccess();
    const guard = new GuestGuard(access as any, { touchLastSeen: jest.fn() } as any);
    await expect(guard.canActivate(ctxFor(request(GRANT_A, TOKEN_A)))).resolves.toBe(true);
    access.findLiveBySessionHash.mockResolvedValueOnce(null);
    await expect(guard.canActivate(ctxFor(request(GRANT_A, TOKEN_A)))).rejects.toBeInstanceOf(NotFoundException);
    // and the next request asks the database again
    expect(access.findLiveBySessionHash).toHaveBeenCalledTimes(2);
  });
});
