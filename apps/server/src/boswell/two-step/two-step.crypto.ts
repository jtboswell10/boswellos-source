// BoswellOS two-step sign-in (AGPL-3.0).
// Pure helpers: app codes, recovery codes. Nothing here logs, and nothing
// returns more than it must.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import {
  RECOVERY_ALPHABET,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_LENGTH,
  TWO_STEP_DIGITS,
  TWO_STEP_ISSUER,
  TWO_STEP_PERIOD_SECONDS,
  TWO_STEP_SECRET_BYTES,
  TWO_STEP_WINDOW,
} from './two-step.constants';

/** Constant-time compare of two strings of any length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

/** 20 random bytes as base32 (what authenticator apps take). */
export function newSecret(): string {
  return new OTPAuth.Secret({ size: TWO_STEP_SECRET_BYTES }).base32;
}

function totpFor(secretBase32: string, label = 'account'): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: TWO_STEP_ISSUER,
    label,
    algorithm: 'SHA1',
    digits: TWO_STEP_DIGITS,
    period: TWO_STEP_PERIOD_SECONDS,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function otpUri(secretBase32: string, email: string): string {
  return totpFor(secretBase32, email).toString();
}

/** The 30-second step number a time falls in. */
export function stepAt(timeMs: number): number {
  return Math.floor(timeMs / 1000 / TWO_STEP_PERIOD_SECONDS);
}

/**
 * The step a presented code belongs to, within one step of drift, or null.
 * Whether that step may still be used is the caller's decision.
 */
export function matchAppCode(secretBase32: string, code: string, timeMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = totpFor(secretBase32).validate({
    token: code,
    timestamp: timeMs,
    window: TWO_STEP_WINDOW,
  });
  return delta === null ? null : stepAt(timeMs) + delta;
}

/** Spaces and dashes out, upper case. */
export function normalizeCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\s-]/g, '').toUpperCase() : '';
}

export type CodeKind = 'app' | 'recovery' | 'invalid';

export function kindOfCode(normalized: string): CodeKind {
  if (/^\d{6}$/.test(normalized)) return 'app';
  const recovery = new RegExp(`^[${RECOVERY_ALPHABET}]{${RECOVERY_CODE_LENGTH}}$`);
  return recovery.test(normalized) ? 'recovery' : 'invalid';
}

/** `xxxxx-xxxxx`, shown once. */
export function newRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) {
    raw += RECOVERY_ALPHABET[randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

export function newRecoveryCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) codes.add(newRecoveryCode());
  return [...codes];
}

/** HMAC-SHA256 with a key derived from the app secret and a fixed label. */
export function hashRecoveryCode(appSecret: string, code: string): string {
  const key = createHmac('sha256', appSecret).update('boswell-two-step-recovery-key').digest();
  return createHmac('sha256', key).update(normalizeCode(code)).digest('hex');
}

/** Index of the stored hash a code matches, looking at every one. */
export function findRecoveryCode(appSecret: string, stored: string[], code: string): number {
  const candidate = hashRecoveryCode(appSecret, code);
  let found = -1;
  stored.forEach((hash, i) => {
    if (safeEqual(candidate, hash) && found === -1) found = i;
  });
  return found;
}

