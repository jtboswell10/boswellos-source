// BoswellOS page sharing (AGPL-3.0).
// Pure helpers for the link key, the 6-digit code and the session token.
// Nothing here logs, and nothing returns more than it must.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { GUEST_NAME_MAX_CHARS } from './guest.constants';

/** base64url HMAC-SHA256 of the grant id and link version. Never stored. */
export function linkKey(secret: string, grantId: string, linkVersion: number): string {
  return createHmac('sha256', secret)
    .update(`boswell-guest-link:${grantId}:${linkVersion}`)
    .digest('base64url');
}

/** Constant-time compare of two strings of any length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export function keyMatches(
  secret: string,
  grantId: string,
  linkVersion: number,
  presented: unknown,
): boolean {
  if (typeof presented !== 'string' || presented.length === 0 || presented.length > 200) {
    return false;
  }
  return safeEqual(linkKey(secret, grantId, linkVersion), presented);
}

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** HMAC of the code, bound to the grant and the code row. */
export function hashCode(secret: string, grantId: string, codeId: string, code: string): string {
  return createHmac('sha256', secret)
    .update(`boswell-guest-code:${grantId}:${codeId}:${code}`)
    .digest('hex');
}

export function codeMatches(
  secret: string,
  grantId: string,
  codeId: string,
  storedHash: string,
  presented: unknown,
): boolean {
  const code = typeof presented === 'string' ? presented.trim() : '';
  // Hash even a malformed code so the time taken does not depend on its shape.
  const candidate = hashCode(secret, grantId, codeId, /^\d{6}$/.test(code) ? code : 'invalid');
  return /^\d{6}$/.test(code) && safeEqual(candidate, storedHash);
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** a@b.c with the middle hidden: j***@e***.com */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local.slice(0, 1)}***@${host.slice(0, 1)}***${tld}`;
}

/**
 * A person's name for a subject line or a comment byline: control characters,
 * line breaks and angle brackets removed, spaces collapsed, length capped.
 */
export function cleanName(raw: unknown, max = GUEST_NAME_MAX_CHARS): string {
  if (typeof raw !== 'string') return '';
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const EMAIL = /^[^\s@<>(),;:"\\]{1,64}@[^\s@<>(),;:"\\]{1,255}\.[^\s@<>(),;:"\\.]{2,63}$/;

/** Lowercased address, or null when it is not a plain email address. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  if (e.length > 254 || !EMAIL.test(e)) return null;
  return e;
}

/** True when the text reads as a phone number rather than an email address. */
export function looksLikePhone(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const t = raw.trim();
  if (t.includes('@')) return false;
  return /^\+?[\d\s().-]{7,20}$/.test(t) && /\d{7,}/.test(t.replace(/\D/g, ''));
}
