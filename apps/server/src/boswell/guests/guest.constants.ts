// BoswellOS page sharing (AGPL-3.0).
export const GUEST_COOKIE = 'bosGuest';
export const GUEST_SESSION_DAYS = 30;
export const GUEST_CODE_MINUTES = 10;
export const GUEST_CODE_MAX_ATTEMPTS = 5;
export const GUEST_CODES_PER_15_MIN = 3;
export const GUEST_CODES_PER_DAY = 10;
export const GUEST_WRONG_ATTEMPTS_PER_DAY = 20;
export const GUEST_COLLAB_TOKEN_MINUTES = 10;
export const GUEST_COMMENT_MAX_CHARS = 5000;
export const GUEST_NAME_MAX_CHARS = 80;

export type GuestRole = 'view' | 'comment' | 'edit';
export const GUEST_ROLES: GuestRole[] = ['view', 'comment', 'edit'];

export const TEXTING_NOT_READY_CODE = 'TEXTING_NOT_READY';
export const TEXTING_NOT_READY_MESSAGE =
  "Texting isn't set up yet. Use an email address for now.";
export const DATABASES_NOT_SHAREABLE_MESSAGE =
  "Databases can't be shared with guests yet.";
