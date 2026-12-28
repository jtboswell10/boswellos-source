// BoswellOS two-step sign-in (AGPL-3.0).
import { appCode } from './two-step.test-kit';
import {
  findRecoveryCode,
  hashRecoveryCode,
  kindOfCode,
  matchAppCode,
  newRecoveryCode,
  newRecoveryCodes,
  newSecret,
  normalizeCode,
  otpUri,
  stepAt,
} from './two-step.crypto';
import { RECOVERY_ALPHABET } from './two-step.constants';

const T = Date.UTC(2026, 11, 27, 12, 0, 10);

describe('app codes', () => {
  const secret = newSecret();

  it('makes a 20 byte secret', () => {
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(newSecret()).not.toBe(secret);
  });

  it('accepts the current code and returns its step', () => {
    expect(matchAppCode(secret, appCode(secret, T), T)).toBe(stepAt(T));
  });

  it('allows one step of drift each way, no more', () => {
    expect(matchAppCode(secret, appCode(secret, T - 30_000), T)).toBe(stepAt(T) - 1);
    expect(matchAppCode(secret, appCode(secret, T + 30_000), T)).toBe(stepAt(T) + 1);
    expect(matchAppCode(secret, appCode(secret, T - 60_000), T)).toBeNull();
    expect(matchAppCode(secret, appCode(secret, T + 60_000), T)).toBeNull();
  });

  it('refuses a wrong or oddly shaped code', () => {
    const right = appCode(secret, T);
    const wrong = right === '000000' ? '000001' : '000000';
    expect(matchAppCode(secret, wrong, T)).toBeNull();
    expect(matchAppCode(secret, right + '1', T)).toBeNull();
    expect(matchAppCode(secret, 'abcdef', T)).toBeNull();
  });

  it('builds a link for authenticator apps: issuer BoswellOS, label the email', () => {
    const uri = otpUri(secret, 'a@b.co');
    expect(uri.startsWith('otpauth://totp/BoswellOS:a%40b.co?')).toBe(true);
    expect(uri).toContain('issuer=BoswellOS');
    expect(uri).toContain('algorithm=SHA1');
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');
  });
});

describe('recovery codes', () => {
  it('are 10 characters, shown xxxxx-xxxxx, with no look-alikes', () => {
    for (let i = 0; i < 50; i++) {
      const c = newRecoveryCode();
      expect(c).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      expect(c).not.toMatch(/[01OIL]/);
    }
    expect(RECOVERY_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('come ten at a time, all different', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
  });

  it('are compared ignoring case, spaces and dashes', () => {
    const code = 'ABCDE-FGH23';
    const stored = [hashRecoveryCode('app-secret', 'ZZZZZ-ZZZZZ'), hashRecoveryCode('app-secret', code)];
    expect(findRecoveryCode('app-secret', stored, 'abcde fgh23')).toBe(1);
    expect(findRecoveryCode('app-secret', stored, ' ab-cdefgh23 ')).toBe(1);
    expect(findRecoveryCode('app-secret', stored, 'ABCDE-FGH24')).toBe(-1);
  });

  it('are stored as a keyed hash that depends on the app secret and shows nothing of the code', () => {
    const h = hashRecoveryCode('one', 'ABCDE-FGH23');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('ABCDE');
    expect(hashRecoveryCode('two', 'ABCDE-FGH23')).not.toBe(h);
  });

  it('tells the kinds of code apart', () => {
    expect(kindOfCode(normalizeCode('123 456'))).toBe('app');
    expect(kindOfCode(normalizeCode('abcde-fgh23'))).toBe('recovery');
    expect(kindOfCode(normalizeCode('abcde-fgh20'))).toBe('invalid');
    expect(kindOfCode(normalizeCode(undefined))).toBe('invalid');
  });
});
