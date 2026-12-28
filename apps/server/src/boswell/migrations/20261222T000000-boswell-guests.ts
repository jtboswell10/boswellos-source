// BoswellOS page sharing (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// Guests: people outside the workspace who can open one page. Four new tables
// only, additive, safe to run twice (IF NOT EXISTS everywhere). Nothing that
// exists is touched.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS boswell_guest_grants (
      id uuid PRIMARY KEY DEFAULT gen_uuid_v7(),
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      email text NOT NULL,
      name text NULL,
      role text NOT NULL CHECK (role IN ('view', 'comment', 'edit')),
      link_version integer NOT NULL DEFAULT 1,
      created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz NULL,
      revoked_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
      last_seen_at timestamptz NULL
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_boswell_guest_grants_live
      ON boswell_guest_grants (page_id, email) WHERE revoked_at IS NULL
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_guest_grants_page
      ON boswell_guest_grants (page_id)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS boswell_guest_codes (
      id uuid PRIMARY KEY DEFAULT gen_uuid_v7(),
      grant_id uuid NOT NULL REFERENCES boswell_guest_grants(id) ON DELETE CASCADE,
      code_hash text NOT NULL,
      expires_at timestamptz NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      consumed_at timestamptz NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_guest_codes_grant
      ON boswell_guest_codes (grant_id, created_at)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS boswell_guest_sessions (
      id uuid PRIMARY KEY DEFAULT gen_uuid_v7(),
      grant_id uuid NOT NULL REFERENCES boswell_guest_grants(id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz NULL
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_guest_sessions_grant
      ON boswell_guest_sessions (grant_id)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS boswell_guest_comments (
      comment_id uuid PRIMARY KEY REFERENCES comments(id) ON DELETE CASCADE,
      grant_id uuid NOT NULL,
      guest_name text NOT NULL
    )
  `.execute(db);
}

// Never run by the app. Written for completeness; a rollback is a manual decision.
export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS boswell_guest_comments`.execute(db);
  await sql`DROP TABLE IF EXISTS boswell_guest_sessions`.execute(db);
  await sql`DROP TABLE IF EXISTS boswell_guest_codes`.execute(db);
  await sql`DROP TABLE IF EXISTS boswell_guest_grants`.execute(db);
}
