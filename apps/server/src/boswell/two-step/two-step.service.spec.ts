// BoswellOS two-step sign-in (AGPL-3.0).
import { EncryptionPurpose, EncryptionService } from '../../integrations/encryption/encryption.service';
import { hashPassword } from '../../common/helpers';
import { AuditEvent } from '../../common/events/audit-events';
import { TwoStepService } from './two-step.service';
import { FakeStore, appCode } from './two-step.test-kit';
import { hashRecoveryCode, newSecret, stepAt } from './two-step.crypto';

const APP_SECRET = 'a-test-app-secret-that-is-long-enough';
const NOW = new Date(Date.UTC(2026, 11, 27, 12, 0, 10));
const user = { id: 'u1', workspaceId: 'w1', email: 'ann@example.com', name: 'Ann' } as any;
const workspace = { id: 'w1' } as any;

let passwordHash: string;
beforeAll(async () => {
  passwordHash = await hashPassword('correct horse');
});

function build() {
  const store = new FakeStore();
  const encryption = new EncryptionService({ getAppSecret: () => APP_SECRET } as any);
  const mail = { sendToQueue: jest.fn(async () => undefined) };
  const audit = { log: jest.fn(), setActorId: jest.fn() };
  const sessionRepo = { deleteAllExceptCurrent: jest.fn(), deleteByUserId: jest.fn() };
  const ws = { disconnectOtherSessions: jest.fn(), disconnectUser: jest.fn() };
  const tokens = { verifyJwt: jest.fn(async () => ({ sub: 'u1', workspaceId: 'w1', type: 'mfa_token' })) };
  const sessions = { createSessionAndToken: jest.fn(async () => 'session-token') };
  const users = {
    findById: jest.fn(async (_id: string, _w: string, opts?: any) =>
      opts?.includePassword ? { ...user, password: passwordHash } : { ...user },
    ),
    updateLastLogin: jest.fn(),
  };
  const service = new TwoStepService(
    store as any,
    encryption,
    users as any,
    sessionRepo as any,
    tokens as any,
    sessions as any,
    mail as any,
    { getAppSecret: () => APP_SECRET } as any,
    ws as any,
    audit as any,
  );
  service.now = () => NOW;
  return { store, encryption, mail, audit, sessionRepo, ws, tokens, sessions, users, service };
}

type Kit = ReturnType<typeof build>;

/** Two-step on, the way `start` and `enable` leave it. */
async function turnedOn(kit: Kit) {
  const { secret } = await kit.service.start(user, 'correct horse');
  const { recoveryCodes } = await kit.service.enable(user, appCode(secret, NOW.getTime()), 'sess-now');
  // enabling used this step; later tests move to the next one
  kit.service.now = () => new Date(NOW.getTime() + 30_000);
  return { secret, recoveryCodes };
}
const later = (kit: Kit, steps: number) => (kit.service.now = () => new Date(NOW.getTime() + steps * 30_000));
const codeAt = (secret: string, kit: Kit) => appCode(secret, kit.service.now().getTime());

async function message(p: Promise<unknown>) {
  try {
    await p;
    return 'no error';
  } catch (e: any) {
    return `${e.getStatus?.()} ${e.message}`;
  }
}

describe('turning it on', () => {
  it('start needs the password, and a wrong one is 400', async () => {
    const kit = build();
    expect(await message(kit.service.start(user, 'nope'))).toBe("400 That password didn't work.");
    expect(kit.store.mfa.size).toBe(0);
  });

  it('start stores the secret only encrypted, and returns it with a link, not enabled yet', async () => {
    const kit = build();
    const out = await kit.service.start(user, 'correct horse');
    expect(out.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(out.uri).toContain(out.secret);
    const row = kit.store.mfa.get('u1')!;
    expect(row.isEnabled).toBe(false);
    expect(row.secret).not.toContain(out.secret);
    expect(kit.encryption.decrypt(row.secret!, EncryptionPurpose.TWO_STEP_SECRETS)).toBe(out.secret);
    expect(await kit.service.status(user)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
  });

  it('start again before enabling replaces the pending secret', async () => {
    const kit = build();
    const a = await kit.service.start(user, 'correct horse');
    const b = await kit.service.start(user, 'correct horse');
    expect(b.secret).not.toBe(a.secret);
  });

  it('enable needs a pending secret', async () => {
    const kit = build();
    expect(await message(kit.service.enable(user, '123456', 's'))).toBe('400 Start again to turn on two-step sign-in.');
  });

  it('enable checks the code against the pending secret and gives 10 recovery codes once', async () => {
    const kit = build();
    const { secret } = await kit.service.start(user, 'correct horse');
    expect(await message(kit.service.enable(user, '000000', 's'))).toBe("400 That code didn't work.");
    expect((await kit.service.status(user)).enabled).toBe(false);

    const out = await kit.service.enable(user, appCode(secret, NOW.getTime()), 'sess-now');
    expect(out.recoveryCodes).toHaveLength(10);
    expect(await kit.service.status(user)).toEqual({ enabled: true, recoveryCodesLeft: 10 });
    // only hashes are kept
    const stored = kit.store.mfa.get('u1')!.backupCodes;
    expect(stored).toHaveLength(10);
    for (const c of out.recoveryCodes) {
      expect(stored).toContain(hashRecoveryCode(APP_SECRET, c));
      expect(stored).not.toContain(c);
    }
  });

  it('enable refuses a recovery code (app code only)', async () => {
    const kit = build();
    await kit.service.start(user, 'correct horse');
    expect(await message(kit.service.enable(user, 'ABCDE-FGH23', 's'))).toBe("400 That code didn't work.");
  });

  it('enable signs out the other sessions, keeps this one, logs and sends a plain notice', async () => {
    const kit = build();
    await turnedOn(kit);
    expect(kit.sessionRepo.deleteAllExceptCurrent).toHaveBeenCalledWith('sess-now', 'u1', 'w1');
    expect(kit.ws.disconnectOtherSessions).toHaveBeenCalledWith('u1', 'sess-now');
    const events = kit.audit.log.mock.calls.map((c: any) => c[0].event);
    expect(events).toEqual([AuditEvent.USER_MFA_ENABLED, AuditEvent.USER_MFA_BACKUP_CODE_GENERATED]);
    expect(kit.mail.sendToQueue).toHaveBeenCalledTimes(1);
  });

  it('start is 409 once it is on', async () => {
    const kit = build();
    await turnedOn(kit);
    expect(await message(kit.service.start(user, 'correct horse'))).toBe('409 Two-step sign-in is already on.');
    expect((await kit.service.status(user)).enabled).toBe(true);
  });
});

describe('checking a code', () => {
  it('accepts one step of drift each way', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit); // now = step+1
    const now = kit.service.now().getTime();
    // previous step was used by enable (step), so use the next one ahead
    expect(await kit.service.verify(workspace, 'p', appCode(secret, now + 30_000))).toBe('session-token');
    // and the one at "now" (older than the one just used) is refused: no going back
    expect(await message(kit.service.verify(workspace, 'p', appCode(secret, now)))).toBe("400 That code didn't work.");
  });

  it('refuses a code for a step at or below the last used one', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    const c = codeAt(secret, kit);
    await kit.service.verify(workspace, 'p', c);
    expect(await message(kit.service.verify(workspace, 'p', c))).toBe("400 That code didn't work.");
    // the code enable used is gone too, even though it is within drift
    later(kit, 1);
    expect(await message(kit.service.verify(workspace, 'p', appCode(secret, NOW.getTime())))).toBe(
      "400 That code didn't work.",
    );
    expect(kit.store.states.get('u1')!.lastUsedStep).toBe(stepAt(NOW.getTime()) + 5);
  });

  it('lets only one of two simultaneous uses of the same code through', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    const c = codeAt(secret, kit);
    const results = await Promise.allSettled([
      kit.service.verify(workspace, 'p', c),
      kit.service.verify(workspace, 'p', c),
      kit.service.verify(workspace, 'p', c),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(kit.sessions.createSessionAndToken).toHaveBeenCalledTimes(1);
  });

  it('a recovery code works once, then is gone', async () => {
    const kit = build();
    const { recoveryCodes } = await turnedOn(kit);
    const first = recoveryCodes[3].toLowerCase().replace('-', ' ');
    expect(await kit.service.verify(workspace, 'p', first)).toBe('session-token');
    expect((await kit.service.status(user)).recoveryCodesLeft).toBe(9);
    expect(await message(kit.service.verify(workspace, 'p', recoveryCodes[3]))).toBe("400 That code didn't work.");
    // the others still work
    expect(await kit.service.verify(workspace, 'p', recoveryCodes[4])).toBe('session-token');
    expect((await kit.service.status(user)).recoveryCodesLeft).toBe(8);
  });

  it('two simultaneous uses of one recovery code give one sign-in', async () => {
    const kit = build();
    const { recoveryCodes } = await turnedOn(kit);
    const results = await Promise.allSettled([
      kit.service.verify(workspace, 'p', recoveryCodes[0]),
      kit.service.verify(workspace, 'p', recoveryCodes[0]),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('a recovery code used to sign in sends a notice with no code in it', async () => {
    const kit = build();
    const { recoveryCodes } = await turnedOn(kit);
    kit.mail.sendToQueue.mockClear();
    await kit.service.verify(workspace, 'p', recoveryCodes[0]);
    expect(kit.mail.sendToQueue).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(kit.mail.sendToQueue.mock.calls[0]);
    for (const c of recoveryCodes) expect(sent).not.toContain(c.replace('-', ''));
  });
});

describe('the lock', () => {
  it('10 wrong codes lock it for 15 minutes, and a right code is refused meanwhile', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    for (let i = 0; i < 10; i++) {
      expect(await message(kit.service.verify(workspace, 'p', '000000'))).toBe("400 That code didn't work.");
    }
    const right = codeAt(secret, kit);
    expect(await message(kit.service.verify(workspace, 'p', right))).toBe(
      '429 Too many wrong codes. Try again in 15 minutes.',
    );
    expect(kit.sessions.createSessionAndToken).not.toHaveBeenCalled();
    // still locked 14 minutes on (use the same clock for the code)
    const t = NOW.getTime() + 5 * 30_000;
    kit.service.now = () => new Date(t + 14 * 60_000);
    expect(await message(kit.service.verify(workspace, 'p', appCode(secret, t + 14 * 60_000)))).toContain('429');
    // after 15 minutes it opens again, with a fresh count
    kit.service.now = () => new Date(t + 15 * 60_000 + 1000);
    expect(await kit.service.verify(workspace, 'p', appCode(secret, t + 15 * 60_000 + 1000))).toBe('session-token');
    expect(kit.store.states.get('u1')!.failedAttempts).toBe(0);
  });

  it('the count is saved even though the request fails', async () => {
    const kit = build();
    await turnedOn(kit);
    await message(kit.service.verify(workspace, 'p', '111111'));
    await message(kit.service.verify(workspace, 'p', '222222'));
    expect(kit.store.states.get('u1')!.failedAttempts).toBe(2);
  });

  it('a right code resets the count', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    for (let i = 0; i < 9; i++) await message(kit.service.verify(workspace, 'p', '000000'));
    expect(kit.store.states.get('u1')!.failedAttempts).toBe(9);
    await kit.service.verify(workspace, 'p', codeAt(secret, kit));
    expect(kit.store.states.get('u1')!.failedAttempts).toBe(0);
  });

  it('wrong codes spread over more than 15 minutes do not add up', async () => {
    const kit = build();
    await turnedOn(kit);
    const t0 = kit.service.now().getTime();
    for (let i = 0; i < 9; i++) await message(kit.service.verify(workspace, 'p', '000000'));
    kit.service.now = () => new Date(t0 + 16 * 60_000);
    await message(kit.service.verify(workspace, 'p', '000000'));
    expect(kit.store.states.get('u1')!.failedAttempts).toBe(1);
    expect(kit.store.states.get('u1')!.lockedUntil).toBeNull();
  });

  it('wrong passwords count toward the same lock', async () => {
    const kit = build();
    await turnedOn(kit);
    for (let i = 0; i < 10; i++) {
      expect(await message(kit.service.disable(user, 'wrong', '000000'))).toBe("400 That password didn't work.");
    }
    expect(await message(kit.service.disable(user, 'correct horse', '000000'))).toContain('429');
    expect(await message(kit.service.verify(workspace, 'p', '000000'))).toContain('429');
  });
});

describe('signed-in changes', () => {
  it('replacing recovery codes needs password and code, and the old ones stop working', async () => {
    const kit = build();
    const { secret, recoveryCodes } = await turnedOn(kit);
    later(kit, 3);
    expect(await message(kit.service.replaceRecoveryCodes(user, 'wrong', codeAt(secret, kit)))).toBe(
      "400 That password didn't work.",
    );
    const out = await kit.service.replaceRecoveryCodes(user, 'correct horse', codeAt(secret, kit));
    expect(out.recoveryCodes).toHaveLength(10);
    expect(await message(kit.service.verify(workspace, 'p', recoveryCodes[0]))).toBe("400 That code didn't work.");
    expect(await kit.service.verify(workspace, 'p', out.recoveryCodes[0])).toBe('session-token');
    const events = kit.audit.log.mock.calls.map((c: any) => c[0].event);
    expect(events).toContain(AuditEvent.USER_MFA_BACKUP_CODE_GENERATED);
  });

  it('turning off deletes the secret and codes, logs, and sends a notice', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 3);
    await kit.service.disable(user, 'correct horse', codeAt(secret, kit));
    expect(kit.store.mfa.has('u1')).toBe(false);
    expect(await kit.service.status(user)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const events = kit.audit.log.mock.calls.map((c: any) => c[0].event);
    expect(events).toContain(AuditEvent.USER_MFA_DISABLED);
    expect(kit.mail.sendToQueue).toHaveBeenCalledTimes(2);
  });

  it('turning off with a recovery code works', async () => {
    const kit = build();
    const { recoveryCodes } = await turnedOn(kit);
    await kit.service.disable(user, 'correct horse', recoveryCodes[9]);
    expect(kit.store.mfa.has('u1')).toBe(false);
  });

  it('changes need it to be on', async () => {
    const kit = build();
    expect(await message(kit.service.disable(user, 'correct horse', '123456'))).toBe('400 Two-step sign-in is off.');
    expect(await message(kit.service.replaceRecoveryCodes(user, 'correct horse', '123456'))).toBe(
      '400 Two-step sign-in is off.',
    );
  });
});

describe('verify (second step of sign-in)', () => {
  it('without a cookie, with a bad cookie, or for another workspace is 401 "Sign in again."', async () => {
    const kit = build();
    await turnedOn(kit);
    expect(await message(kit.service.verify(workspace, undefined, '123456'))).toBe('401 Sign in again.');
    kit.tokens.verifyJwt.mockRejectedValueOnce(new Error('expired'));
    expect(await message(kit.service.verify(workspace, 'p', '123456'))).toBe('401 Sign in again.');
    kit.tokens.verifyJwt.mockResolvedValueOnce({ sub: 'u1', workspaceId: 'other', type: 'mfa_token' });
    expect(await message(kit.service.verify(workspace, 'p', '123456'))).toBe('401 Sign in again.');
  });

  it('only accepts a token of the pending type', async () => {
    const kit = build();
    await turnedOn(kit);
    await kit.service.verify(workspace, 'p', '000000').catch(() => undefined);
    expect(kit.tokens.verifyJwt).toHaveBeenCalledWith('p', 'mfa_token');
  });

  it('a disabled or deleted person is 401, and nothing is counted or created', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    for (const gone of [{ deactivatedAt: new Date() }, { deletedAt: new Date() }, null]) {
      kit.users.findById.mockResolvedValueOnce(gone ? { ...user, ...gone } : undefined);
      expect(await message(kit.service.verify(workspace, 'p', codeAt(secret, kit)))).toBe('401 Sign in again.');
    }
    expect(kit.sessions.createSessionAndToken).not.toHaveBeenCalled();
    expect(kit.users.updateLastLogin).not.toHaveBeenCalled();
  });

  it('is 401 if two-step was turned off meanwhile', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 3);
    await kit.service.disable(user, 'correct horse', codeAt(secret, kit));
    later(kit, 6);
    expect(await message(kit.service.verify(workspace, 'p', codeAt(secret, kit)))).toBe('401 Sign in again.');
    expect(kit.sessions.createSessionAndToken).not.toHaveBeenCalled();
  });

  it('on success updates last login, logs the sign-in, and makes the session', async () => {
    const kit = build();
    const { secret } = await turnedOn(kit);
    later(kit, 5);
    expect(await kit.service.verify(workspace, 'p', codeAt(secret, kit))).toBe('session-token');
    expect(kit.users.updateLastLogin).toHaveBeenCalledWith('u1', 'w1');
    const login = kit.audit.log.mock.calls.map((c: any) => c[0]).find((e: any) => e.event === AuditEvent.USER_LOGIN);
    expect(login.metadata).toEqual({ source: 'password', twoStep: true });
  });

  it('no wrong code makes a session, last login or sign-in log', async () => {
    const kit = build();
    await turnedOn(kit);
    kit.audit.log.mockClear();
    await message(kit.service.verify(workspace, 'p', '000000'));
    expect(kit.sessions.createSessionAndToken).not.toHaveBeenCalled();
    expect(kit.users.updateLastLogin).not.toHaveBeenCalled();
    expect(kit.audit.log).not.toHaveBeenCalled();
  });
});

describe('nothing secret leaves', () => {
  it('no audit line or email carries a secret, code or hash', async () => {
    const kit = build();
    const { secret, recoveryCodes } = await turnedOn(kit);
    later(kit, 3);
    const fresh = await kit.service.replaceRecoveryCodes(user, 'correct horse', codeAt(secret, kit));
    later(kit, 6);
    await kit.service.disable(user, 'correct horse', codeAt(secret, kit));
    const blob = JSON.stringify([kit.audit.log.mock.calls, kit.mail.sendToQueue.mock.calls]);
    for (const c of [...recoveryCodes, ...fresh.recoveryCodes]) {
      expect(blob).not.toContain(c);
      expect(blob).not.toContain(hashRecoveryCode(APP_SECRET, c));
    }
    expect(blob).not.toContain(secret);
    expect(blob).not.toContain(passwordHash);
  });

  it('the status line returns no secret, code or hash', async () => {
    const kit = build();
    await turnedOn(kit);
    expect(Object.keys(await kit.service.status(user)).sort()).toEqual(['enabled', 'recoveryCodesLeft']);
  });

  it('a stored secret of a different purpose does not open', () => {
    const kit = build();
    const enc = kit.encryption.encrypt(newSecret(), EncryptionPurpose.TWO_STEP_SECRETS);
    expect(() => kit.encryption.decrypt(enc, EncryptionPurpose.INTEGRATION_TOKENS)).toThrow();
  });
});
