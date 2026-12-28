# Page sharing with guests: contract

A guest is a person outside the workspace who can open exactly one page. A guest
is NOT a user: no `users` row, no space role, no access token. Everything a guest
can do goes through `/api/guest/:grantId/*` and one collaboration token.
Anything not listed here is refused.

## Rules for every lane
- Never open, read, copy or enable any file under an `ee` folder. Open files that
  import from `ee` may be read and edited; replace the import, don't follow it.
- Our code lives in `boswell/` folders with the header `// BoswellOS page sharing (AGPL-3.0).`
- Keep edits to upstream files small. Comments only where the reason isn't obvious.
- Plain English in the interface, no em dashes. Works at 390 px wide and in dark mode.
- Never print or commit secrets. Never touch the live `boswellos` compose project,
  its database, or port 3110/3111. Send no email or text to anyone.
- Shared worktree: commit only your own files by path (`git commit <paths>`), never `git add -A`.

## Tables (migration `20261222T000000-boswell-guests`, additive, IF NOT EXISTS)
- `boswell_guest_grants`: id uuid v7, workspace_id, page_id (FK pages, cascade), email (lowercased),
  name null, role `view|comment|edit`, link_version int default 1, created_by, created_at,
  updated_at, revoked_at null, revoked_by null, last_seen_at null.
  Unique (page_id, email) where revoked_at is null.
- `boswell_guest_codes`: id, grant_id (cascade), code_hash, expires_at, attempts int default 0,
  consumed_at null, created_at.
- `boswell_guest_sessions`: id, grant_id (cascade), token_hash unique, created_at, expires_at, revoked_at null.
- `boswell_guest_comments`: comment_id PK (FK comments, cascade), grant_id, guest_name.

## Secrets and limits
- Link: `${APP_URL}/guest/<grantId>/<key>`; key = base64url HMAC-SHA256(APP_SECRET, `boswell-guest-link:<grantId>:<link_version>`).
  Never stored. "New link" bumps link_version, which kills the old link and all sessions and codes.
- Code: 6 digits from `crypto.randomInt`, stored as HMAC with grant id and code id, valid 10 minutes,
  one use, 5 attempts. The attempt is counted atomically (one conditional UPDATE) before comparing, in constant time.
  A new code voids earlier ones. At most 3 codes per 15 minutes and 10 per day per grant,
  and 20 wrong attempts per day per grant (counted from the codes table). Plus a per-IP named throttler `GUEST_AUTH` (20/min).
- Session: 32 random bytes, only its SHA-256 is stored, 30 days. Cookie `bosGuest`, httpOnly, sameSite lax,
  secure on https, path `/api/guest/<grantId>`.
- Every guest request re-reads session + grant + page from the database: session live, grant not revoked,
  page not deleted, page not a database, workspace matches. So changes apply on the next request.
- Every failure to match grant/key gives the same 404. Guest responses carry `Cache-Control: no-store`,
  and the guest page sends `Referrer-Policy: no-referrer` and noindex.
- Cookie-authenticated guest POSTs require JSON content type (Nest default is fine) and rely on sameSite lax.

## Staff routes (session sign-in only, `@RequireSessionAuth`; API keys refused), all POST, need validateCanEdit on the page
- `/api/page-guests/list {pageId}` -> `{ guests: Grant[], canShare, reason? , contacts: 'ready'|'needs_permission'|'off' }`
  Grant = `{id,email,name,role,createdAt,lastSeenAt,invitedBy:{name}}`. Only live grants.
- `/api/page-guests/add {pageId, contact, name?, role, sendEmail}` -> `{guest, link, emailed}`. An existing live grant for the address is updated.
  A phone number is refused with 400 code `TEXTING_NOT_READY`, message: "Texting isn't set up yet. Use an email address for now."
  Databases (`is_base`) refused: "Databases can't be shared with guests yet." Sharing off for the workspace or space (`isSharingAllowed`) refused.
- `/api/page-guests/update {grantId, role}`; `/remove {grantId}`; `/link {grantId}` -> `{link}`; `/new-link {grantId}` -> `{link}`; `/resend {grantId}`.
- `/api/page-guests/contacts {query}` -> `{contacts:[{name,email?,phone?}], status}`. Gate with `connectorsAllowed`; calls bridge tool `contacts_search`
  `{query, max?}` returning `{ok, contacts:[{name, emails:string[], phones:string[], account}], needs_permission: string[]}`. Reuse `BridgeClient`.
- Role change, removal and new link immediately call the collaboration recheck for that grant.

## Guest routes (`@Public()` on the normal guard, then our GuestGuard except the first three)
- POST `/api/guest/:grantId/start {key}` -> `{maskedEmail, invitedBy, signedIn}` (no page title before the code is confirmed)
- POST `/api/guest/:grantId/code {key}` -> `{sent:true}`
- POST `/api/guest/:grantId/verify {key, code}` -> sets cookie, `{ok:true}`
- POST `/api/guest/:grantId/page` -> `{page:{id,title,icon,coverPhoto,content,updatedAt}, role, guest:{name,email}}`
  Content for a guest: comment marks removed unless role is comment/edit; embedded content from other pages, embedded databases and
  subpage lists replaced or left inert; links to files rewritten to the guest file route only when the file belongs to this page.
- GET `/api/guest/:grantId/files/:fileId/:fileName` -> only when `attachment.pageId === grant.pageId` and same workspace; `Cache-Control: private, no-store`;
  same content-disposition and sandbox headers as the normal file route.
- POST `/api/guest/:grantId/comments` (list), `/comments/create {content, parentCommentId?}`: comment and edit roles only. Guest comments are
  page-level or replies (no inline marks). creatorId null + a `boswell_guest_comments` row. Parent must be on this page and top-level.
  Content is limited to plain paragraphs, text, bold, italic and links (http, https, mailto); mentions and everything else removed. 5,000 characters. No edit, resolve or delete.
  Authors are returned as `{name}` only, never email or id. No notification to anyone.
- POST `/api/guest/:grantId/collab-token` -> edit role only; `{token}`, JWT type `guest_collab`, 10 minutes, `{sessionId, grantId, pageId, workspaceId}`.
- POST `/api/guest/:grantId/sign-out`.
- No history, search, AI, uploads, databases, title change, page list or export. Edit means the page body.

## Collaboration
- `onAuthenticate` accepts `guest_collab` only for `page.<grant.pageId>`, after a live check of session and grant with role edit.
  Context is `{guest:{grantId, sessionId, name}}` with NO `user`. Persistence, contributors, history, awareness and update broadcasts must
  tolerate that; awareness name is fixed from the grant ("<name> (guest)"). A guest edit sends no mention notifications.
- Guests get no other socket. What the collab server broadcasts to that document must not include comment text or data from other pages.
- Recheck by grant id: revoked, new link, or role no longer edit closes the connection.
- Staff comment lists show guest comments with the guest's name and "(guest)".

## Client
- `apps/client/src/boswell/guests/`: `share-window` (people + existing public "Share to web" controls together, replacing the ee share import in
  `page-header-menu.tsx`), `guest-page` at `/guest/:grantId/:key` (public, outside `Layout`), `guest-editor`.
- The guest page uses its own small fetch wrapper for `/api/guest/*` (never the shared axios client, whose 401 handling redirects to login)
  and must not mount anything that calls member APIs. After sign-in it replaces the URL with `/guest/<grantId>` so the key leaves the address bar;
  `/guest/:grantId` with a live cookie opens the page, without one it says to use the link in the email.
- The staff comment list shows the guest name when `guestName` is present.

## Fixed wording for the two emails (use exactly)
Invitation. Subject: `{inviter} shared a page with you on BoswellOS`. No page title in the subject.
Body: `{inviter} shared the page "{title}" with you on BoswellOS.` / `You can {read it | read it and leave comments | read it and make changes}. We'll email you a 6-digit code to confirm it's you when you open it.` / button `Open the page` / `This link is for {email}. If you weren't expecting it, you can ignore this email.`
Code. Subject: `Your BoswellOS code is {code}`. Body: `Your code is {code}. It works once and expires in 10 minutes.` / `If you didn't ask for it, you can ignore this email.`
