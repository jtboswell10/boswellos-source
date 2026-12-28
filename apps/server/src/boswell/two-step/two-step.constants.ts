// BoswellOS two-step sign-in (AGPL-3.0).
export const TWO_STEP_COOKIE = 'twoStepToken';
export const TWO_STEP_COOKIE_PATH = '/api/two-step';
export const TWO_STEP_COOKIE_MAX_AGE_MS = 5 * 60 * 1000;

export const TWO_STEP_ISSUER = 'BoswellOS';
export const TWO_STEP_SECRET_BYTES = 20;
export const TWO_STEP_PERIOD_SECONDS = 30;
export const TWO_STEP_DIGITS = 6;
/** One step of drift each way. */
export const TWO_STEP_WINDOW = 1;

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_LENGTH = 10;
/** No 0/O, 1/I/L look-alikes. */
export const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const MAX_WRONG_CODES = 10;
export const WRONG_CODE_WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;

export const MSG_LOCKED = 'Too many wrong codes. Try again in 15 minutes.';
export const MSG_WRONG_CODE = "That code didn't work.";
export const MSG_WRONG_PASSWORD = "That password didn't work.";
export const MSG_SIGN_IN_AGAIN = 'Sign in again.';
