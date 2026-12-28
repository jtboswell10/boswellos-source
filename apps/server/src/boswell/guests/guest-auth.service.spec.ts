// BoswellOS page sharing (AGPL-3.0).
import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { GuestAuthService, WRONG_CODE_MESSAGE } from './guest-auth.service';
import { GuestRepo } from './guest.repo';
import { hashCode, hashSessionToken, linkKey } from './guest.crypto';

const SECRET = 'test-secret-that-is-long-enough-0123456789';
const WS = '0192a0b4-0000-7000-8000-0000000000aa';
const GRANT = '0192a0b4-0000-7000-8000-000000000001';
const OTHER = '0192a0b4-0000-7000-8000-000000000002';

// An in-memory stand-in for the codes and sessions tables. Each method does
// its whole check-and-change without awaiting in the middle, the way one SQL
// statement is atomic in the database.
class FakeRepo {
  codes: any[] = [];
  sessions: any[] = [];
  wrong = 0;
  issued: 'ok' | 'rate_limited' | 'gone' = 'ok';
  async wrongAttemptsToday() {
    return this.wrong;
  }
  async issueCode(a: any) {
    if (this.issued !== 'ok') return this.issued;
    this.codes.forEach((c) => !c.consumedAt && (c.expiresAt = new Date(0)));
    this.codes.push({ ...a, attempts: 0, consumedAt: null });
    return 'ok' as const;
  }
  async countAttempt(grantId: string) {
    const live = this.codes
      .filter((c) => c.grantId === grantId && !c.consumedAt && c.expiresAt > new Date() && c.attempts < 5)
      .pop();
    if (!live) return null;
    live.attempts++;
    return { id: live.codeId, codeHash: live.codeHash };
  }
  async consumeCodeAndCreateSession(a: any) {
    const c = this.codes.find((x) => x.codeId === a.codeId && !x.consumedAt && x.expiresAt > new Date());
    if (!c) return false;
    c.consumedAt = new Date();
    this.sessions.push({ grantId: a.grantId, tokenHash: a.tokenHash });
    return true;
  }
  async revokeSession() {}
}

function setup(over: Partial<any> = {}) {
  const repo = new FakeRepo();
  const grant = {
    id: GRANT,
    workspaceId: WS,
    email: 'jane@example.com',
    linkVersion: 1,
    invitedByName: 'Alex',
    ...over,
  };
  const access = {
    findLiveGrant: jest.fn(async (id: string, ws: string) => (id === grant.id && ws === WS && !over.revoked ? grant : null)),
    findLiveBySessionHash: jest.fn(async () => null),
  };
  const sent: { to: string; code: string }[] = [];
  const mail = { sendCode: jest.fn(async (to: string, code: string) => (sent.push({ to, code }), true)) };
  const env = { getAppSecret: () => SECRET, getAppUrl: () => 'https://os.example.com' };
  const svc = new GuestAuthService(repo as unknown as GuestRepo, access as any, mail as any, env as any);
  const key = linkKey(SECRET, GRANT, 1);
  return { svc, repo, access, mail, sent, key, grant };
}

async function bodyOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e: any) {
    return { status: e.getStatus?.(), body: e.getResponse?.() };
  }
  return null;
}

describe('guest link', () => {
  it('builds the link from the grant id and its key', () => {
    const { svc, key } = setup();
    expect(svc.linkFor(GRANT, 1)).toBe(`https://os.example.com/guest/${GRANT}/${key}`);
  });

  it('answers the very same 404 for a wrong key, an unknown grant, a revoked grant and a bad id', async () => {
    const good = setup();
    const revoked = setup({ revoked: true });
    const results = [
      await bodyOf(good.svc.start(GRANT, 'wrong-key', WS)),
      await bodyOf(good.svc.start(OTHER, good.key, WS)),
      await bodyOf(revoked.svc.start(GRANT, revoked.key, WS)),
      await bodyOf(good.svc.start('not-a-uuid', good.key, WS)),
      await bodyOf(good.svc.start(GRANT, undefined, WS)),
      await bodyOf(good.svc.start(GRANT, good.key, '0192a0b4-0000-7000-8000-0000000000bb')),
    ];
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0]?.status).toBe(404);
  });

  it('refuses the old key after a new link (version bumped)', async () => {
    const { svc, grant } = setup({ linkVersion: 2 });
    const old = linkKey(SECRET, GRANT, 1);
    expect(grant.linkVersion).toBe(2);
    await expect(svc.start(GRANT, old, WS)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.start(GRANT, linkKey(SECRET, GRANT, 2), WS)).resolves.toMatchObject({ maskedEmail: 'j***@e***.com' });
  });

  it('does not name the page before the code is confirmed', async () => {
    const { svc, key } = setup();
    const out = await svc.start(GRANT, key, WS);
    expect(Object.keys(out).sort()).toEqual(['invitedBy', 'maskedEmail', 'signedIn']);
    expect(out.signedIn).toBe(false);
  });

  it('reports signedIn only for a live session on this grant', async () => {
    const { svc, key, access } = setup();
    access.findLiveBySessionHash.mockResolvedValueOnce({} as any);
    expect((await svc.start(GRANT, key, WS, 'cookie-token-value-cookie-token')).signedIn).toBe(true);
    expect(access.findLiveBySessionHash).toHaveBeenCalledWith(GRANT, WS, hashSessionToken('cookie-token-value-cookie-token'));
  });
});

describe('emailed code', () => {
  it('sends a six-digit code to the grant address only, and stores only a hash', async () => {
    const { svc, key, repo, sent } = setup();
    await expect(svc.sendCode(GRANT, key, WS)).resolves.toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('jane@example.com');
    expect(sent[0].code).toMatch(/^\d{6}$/);
    const row = repo.codes[0];
    expect(JSON.stringify(row)).not.toContain(sent[0].code);
    expect(row.codeHash).toBe(hashCode(SECRET, GRANT, row.codeId, sent[0].code));
    const minutes = (row.expiresAt.getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(9.5);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it('voids the earlier code when a new one is asked for', async () => {
    const { svc, key, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    await svc.sendCode(GRANT, key, WS);
    await expect(svc.verify(GRANT, key, sent[0].code, WS)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.verify(GRANT, key, sent[1].code, WS)).resolves.toHaveProperty('token');
  });

  it('says 429 when the limits are hit and sends nothing', async () => {
    const { svc, key, repo, mail } = setup();
    repo.issued = 'rate_limited';
    const r = await bodyOf(svc.sendCode(GRANT, key, WS));
    expect(r?.status).toBe(429);
    expect(mail.sendCode).not.toHaveBeenCalled();
  });

  it('says 404 when the grant vanished while the code was being stored', async () => {
    const { svc, key, repo } = setup();
    repo.issued = 'gone';
    await expect(svc.sendCode(GRANT, key, WS)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('needs a valid key before it does anything', async () => {
    const { svc, repo, mail } = setup();
    await expect(svc.sendCode(GRANT, 'nope', WS)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.codes).toHaveLength(0);
    expect(mail.sendCode).not.toHaveBeenCalled();
  });
});

describe('verifying a code', () => {
  it('opens a session with the right code and keeps only the token hash', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    const { token, expiresAt } = await svc.verify(GRANT, key, sent[0].code, WS);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(repo.sessions).toEqual([{ grantId: GRANT, tokenHash: hashSessionToken(token) }]);
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
  });

  it('works once', async () => {
    const { svc, key, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    await svc.verify(GRANT, key, sent[0].code, WS);
    await expect(svc.verify(GRANT, key, sent[0].code, WS)).rejects.toThrow(WRONG_CODE_MESSAGE);
  });

  it('fails after the code has expired', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    repo.codes[0].expiresAt = new Date(Date.now() - 1000);
    await expect(svc.verify(GRANT, key, sent[0].code, WS)).rejects.toThrow(WRONG_CODE_MESSAGE);
    expect(repo.sessions).toHaveLength(0);
  });

  it('allows five tries, then even the right code is refused', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    const wrong = sent[0].code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await expect(svc.verify(GRANT, key, wrong, WS)).rejects.toThrow(WRONG_CODE_MESSAGE);
    }
    expect(repo.codes[0].attempts).toBe(5);
    await expect(svc.verify(GRANT, key, sent[0].code, WS)).rejects.toThrow(WRONG_CODE_MESSAGE);
    expect(repo.sessions).toHaveLength(0);
  });

  it('counts the try before it compares, so a wrong guess is never free', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    const spy = jest.spyOn(repo, 'countAttempt');
    await expect(svc.verify(GRANT, key, 'abcdef', WS)).rejects.toBeInstanceOf(BadRequestException);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(repo.codes[0].attempts).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('gives the same answer for a wrong, a malformed and a missing code', async () => {
    const { svc, key, sent } = setup();
    const none = await bodyOf(svc.verify(GRANT, key, '123456', WS));
    await svc.sendCode(GRANT, key, WS);
    const wrong = await bodyOf(svc.verify(GRANT, key, sent[0].code === '123456' ? '654321' : '123456', WS));
    const junk = await bodyOf(svc.verify(GRANT, key, 'x', WS));
    const missing = await bodyOf(svc.verify(GRANT, key, undefined, WS));
    expect(wrong).toEqual(none);
    expect(junk).toEqual(none);
    expect(missing).toEqual(none);
  });

  it('stops at 20 wrong tries a day, whatever the code', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    repo.wrong = 20;
    const r = await bodyOf(svc.verify(GRANT, key, sent[0].code, WS));
    expect(r?.status).toBe(429);
    expect(repo.sessions).toHaveLength(0);
  });

  it('lets only one of two parallel right answers through', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    const results = await Promise.allSettled([
      svc.verify(GRANT, key, sent[0].code, WS),
      svc.verify(GRANT, key, sent[0].code, WS),
      svc.verify(GRANT, key, sent[0].code, WS),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(repo.sessions).toHaveLength(1);
  });

  it('does not let parallel guesses beat the five-try limit', async () => {
    const { svc, key, repo, sent } = setup();
    await svc.sendCode(GRANT, key, WS);
    const wrong = sent[0].code === '000000' ? '111111' : '000000';
    await Promise.allSettled(Array.from({ length: 12 }, () => svc.verify(GRANT, key, wrong, WS)));
    expect(repo.codes[0].attempts).toBe(5);
  });

  it('needs a valid key', async () => {
    const { svc } = setup();
    await expect(svc.verify(GRANT, 'bad', '123456', WS)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('rate-limit error type', () => {
  it('is a plain HttpException with a readable message', async () => {
    const { svc, key, repo } = setup();
    repo.issued = 'rate_limited';
    await expect(svc.sendCode(GRANT, key, WS)).rejects.toBeInstanceOf(HttpException);
  });
});
