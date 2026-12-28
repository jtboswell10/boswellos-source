# Two-step sign-in: contract

A person can turn on a second step for their own account: after the password, a
6-digit code from an authenticator app, or a recovery code. It is optional for
everyone. The working rules at the end of `tables-contract.md` apply, plus: never
open, read or copy anything in an `ee` folder. `App.tsx` and
`account-mfa-section.tsx` import `@/ee/mfa` today; replace those imports without
opening what they point to.

## Data

Upstream's open `user_mfa` table (one row per user): `secret` holds the encrypted
app secret, `is_enabled`, `backup_codes` holds recovery-code hashes, `method` is
`totp`. Our own migration `<date>-boswell-two-step.ts` adds
`boswell_two_step (user_id uuid primary key references users on delete cascade,
last_used_step bigint, failed_attempts int not null default 0, window_started_at
timestamptz, locked_until timestamptz)`.

## Server: `apps/server/src/boswell/two-step/`

- **Secret:** 20 random bytes, stored only through `EncryptionService`
  with a new purpose, `TWO_STEP_SECRETS = 'two-step-secrets'`. App codes:
  `otpauth` (already installed), SHA1, 6 digits, 30 seconds, one step of drift
  each way. Issuer "BoswellOS", label the person's email.
- **No reuse:** a code for a step at or below `last_used_step` is refused. Accepting
  a code saves its step in the same transaction, with the row locked
  (`for update`), so two requests can't both use it.
- **Recovery codes:** 10, each 10 random characters from an alphabet without
  look-alikes, shown as `xxxxx-xxxxx`. Stored as HMAC-SHA256 with a key derived
  from the app secret and a fixed label. Compared ignoring case, spaces and
  dashes. Each works once; using it removes it under the same lock.
- **Attempts:** 10 wrong codes within 15 minutes lock the second step for that
  person for 15 minutes (429, "Too many wrong codes. Try again in 15 minutes.").
  Counts are saved even though the request fails, and right codes are refused
  while locked. A right code resets the count. The `auth` throttler applies too.

All routes are `POST` under `/api/two-step`. Signed-in routes use `JwtAuthGuard`
and `@RequireSessionAuth()`: an API key can never change them.

| Route | Body | Does |
| --- | --- | --- |
| `status` | | `{enabled, recoveryCodesLeft}` |
| `start` | `password` | new secret, not enabled yet; returns `{secret, uri}`. 409 if already on |
| `enable` | `code` | checks the code against the pending secret, turns it on, returns `{recoveryCodes}` once, signs out the person's other sessions |
| `recovery-codes` | `password, code` | replaces all recovery codes, returns the new ones |
| `disable` | `password, code` | turns it off and deletes the secret and codes |
| `verify` | `code` | public, second step of sign-in; needs the pending cookie |

`code` is an app code or a recovery code, except in `enable`: app code only.
A wrong password is 400, a wrong code is 400 "That code didn't work.", and wrong
passwords count toward the same lock.

### Signing in

`AuthService.login` does its password and email checks, then, **before** updating
last login, logging or making a session, looks at `user_mfa`. If it is enabled it
returns a "second step needed" result and no token. The controller then sets the
cookie `twoStepToken` (httpOnly, sameSite lax, secure when https, path
`/api/two-step`, 5 minutes) holding `TokenService.generateMfaToken`, sets no
`authToken`, and answers `{userHasMfa: true}`, which `use-auth.ts` understands.
Remove the upstream block that loads the ee service: nothing in our build has it.

`verify` checks the cookie with `verifyJwt(token, JwtType.MFA_TOKEN)`, loads the
person again (disabled, deleted or other workspace: 401), refuses a token issued
before the person's last password change if that is known, checks the code, then
updates last login, logs the sign-in, makes the session, sets `authToken` the way
the auth controller does and clears `twoStepToken`. Any problem with the cookie is
401 "Sign in again." If two-step was turned off meanwhile: also 401.

Every other way to get a session must respect it: password reset already asks for
a new sign-in; check the others (`createSessionAndToken` callers) and test that
none skips it. A pending token must not work as an `authToken`, for collaboration,
or on the websocket: add a test.

An email goes to the person when two-step is turned on, turned off, when recovery
codes are replaced, and when a recovery code is used. Use the existing mail queue
and template style, no codes or secrets in it. Audit events
`USER_MFA_ENABLED`, `USER_MFA_DISABLED`, `USER_MFA_BACKUP_CODE_GENERATED`.
Nothing here is ever logged or returned elsewhere: no secret, code or hash.

`scripts/boswell/two-step-reset.sh <email>` turns it off for someone who lost
both phone and codes. It must be run on the server by hand, prints who it will
change and asks for `yes`, and takes container and database names from variables
with the live ones as defaults. Don't run it against the live site.

## Client: `apps/client/src/boswell/two-step/`

- **My Profile** (`account-mfa-section.tsx`): "Two-step sign-in", one line saying
  what it is, and "On" or "Off". Off: "Turn on" opens a window: password; then the
  QR code (drawn in the browser with `qrcode`, black on white in dark mode too),
  the key as text with Copy, and a code field; then the 10 recovery codes with Copy
  and Download, and a "I've saved these codes" box that must be ticked to finish.
  Closing before the last step warns that the codes won't be shown again.
  On: how many recovery codes are left (a warning at 3 or fewer), "New recovery
  codes" and "Turn off", each asking for password and code.
- **Sign-in** (`/login/mfa`): matches the login page. One field "Code",
  `autocomplete="one-time-code"`, numeric keyboard, sends itself at 6 digits; "Use a
  recovery code" switches the field; "Back to sign in". After success go where
  `getPostLoginRedirect()` says. "Sign in again." sends them to the login page with
  the message and keeps the redirect.
- `/login/mfa/setup` (required setup, a paid feature we don't have) redirects to
  `/login`. Remove its ee import.
- 390 px, dark mode, Mantine theme colors, `t()` for text, keyboard usable.

## Tests

Server: code check with drift, reuse refused, two simultaneous uses of the same
code (against a transaction mock or real database if one is easy), recovery code
once only, lock after 10 and that it holds for right codes, enable needs a pending
secret, login gives no session or cookie when on, pending token refused as a
session, API key refused, disabled person refused in `verify`. Client: turn-on
flow, recovery codes gate, challenge page success, wrong code, expired.
Run them and both `tsc` once; fix what fails and rerun only that.
