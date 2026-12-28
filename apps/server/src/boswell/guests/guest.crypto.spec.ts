// BoswellOS page sharing (AGPL-3.0).
import {
  cleanName,
  codeMatches,
  hashCode,
  hashSessionToken,
  keyMatches,
  linkKey,
  looksLikePhone,
  maskEmail,
  newCode,
  newSessionToken,
  normalizeEmail,
} from './guest.crypto';

const SECRET = 'test-secret-that-is-long-enough-0123456789';
const GRANT = '0192a0b4-0000-7000-8000-000000000001';
const OTHER = '0192a0b4-0000-7000-8000-000000000002';

describe('link key', () => {
  it('is stable for a grant and version', () => {
    expect(linkKey(SECRET, GRANT, 1)).toBe(linkKey(SECRET, GRANT, 1));
    expect(linkKey(SECRET, GRANT, 1)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('changes with the grant, the version and the secret', () => {
    const k = linkKey(SECRET, GRANT, 1);
    expect(linkKey(SECRET, OTHER, 1)).not.toBe(k);
    expect(linkKey(SECRET, GRANT, 2)).not.toBe(k);
    expect(linkKey('another-secret-another-secret-0000', GRANT, 1)).not.toBe(k);
  });

  it('matches only the exact key', () => {
    const k = linkKey(SECRET, GRANT, 1);
    expect(keyMatches(SECRET, GRANT, 1, k)).toBe(true);
    expect(keyMatches(SECRET, GRANT, 1, k.slice(0, -1))).toBe(false);
    expect(keyMatches(SECRET, GRANT, 1, k + 'a')).toBe(false);
    expect(keyMatches(SECRET, GRANT, 1, '')).toBe(false);
    expect(keyMatches(SECRET, GRANT, 1, undefined)).toBe(false);
    expect(keyMatches(SECRET, GRANT, 1, 12345)).toBe(false);
    expect(keyMatches(SECRET, GRANT, 1, 'x'.repeat(5000))).toBe(false);
  });

  it('stops matching once the version moves on (new link)', () => {
    const old = linkKey(SECRET, GRANT, 1);
    expect(keyMatches(SECRET, GRANT, 2, old)).toBe(false);
  });

  it("one grant's key does not open another grant", () => {
    expect(keyMatches(SECRET, OTHER, 1, linkKey(SECRET, GRANT, 1))).toBe(false);
  });
});

describe('codes', () => {
  it('are six digits', () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it('are bound to the grant and the code row', () => {
    const h = hashCode(SECRET, GRANT, 'code-1', '123456');
    expect(codeMatches(SECRET, GRANT, 'code-1', h, '123456')).toBe(true);
    expect(codeMatches(SECRET, GRANT, 'code-1', h, ' 123456 ')).toBe(true);
    expect(codeMatches(SECRET, GRANT, 'code-1', h, '123457')).toBe(false);
    expect(codeMatches(SECRET, OTHER, 'code-1', h, '123456')).toBe(false);
    expect(codeMatches(SECRET, GRANT, 'code-2', h, '123456')).toBe(false);
  });

  it('refuse anything that is not six digits', () => {
    const h = hashCode(SECRET, GRANT, 'c', 'invalid');
    for (const bad of ['', '12345', '1234567', 'abcdef', null, undefined, 123456, {}]) {
      expect(codeMatches(SECRET, GRANT, 'c', h, bad)).toBe(false);
    }
  });
});

describe('session token', () => {
  it('is 32 random bytes and only its hash is kept', () => {
    const a = newSessionToken();
    const b = newSessionToken();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(hashSessionToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(a)).not.toContain(a);
  });
});

describe('names and addresses', () => {
  it('hides most of an address', () => {
    expect(maskEmail('jane@example.com')).toBe('j***@e***.com');
  });

  it('removes line breaks and control characters from a name', () => {
    expect(cleanName('Alex\r\nBcc: evil@x.com')).toBe('Alex Bcc: evil@x.com');
    expect(cleanName('a\u0000b‮c')).toBe('a b c');
    expect(cleanName('  <b>x</b>  ')).toBe('b x /b');
    expect(cleanName('x'.repeat(500))).toHaveLength(80);
    expect(cleanName(42 as any)).toBe('');
  });

  it('normalises plain addresses and refuses the rest', () => {
    expect(normalizeEmail('  Jane@Example.COM ')).toBe('jane@example.com');
    for (const bad of ['', 'nope', 'a@b', 'a b@c.com', 'a@b.com\nBcc: x@y.com', '<a@b.com>', 'a@b@c.com', null]) {
      expect(normalizeEmail(bad as any)).toBeNull();
    }
  });

  it('tells a phone number from an address', () => {
    expect(looksLikePhone('+1 (555) 123-4567')).toBe(true);
    expect(looksLikePhone('555-123-4567')).toBe(true);
    expect(looksLikePhone('jane@example.com')).toBe(false);
    expect(looksLikePhone('jane')).toBe(false);
  });
});
