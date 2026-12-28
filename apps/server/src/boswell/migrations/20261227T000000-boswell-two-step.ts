// BoswellOS two-step sign-in (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// One row per person who has used two-step sign-in: the last app-code step
// accepted (so a code works once) and the wrong-code counter. Additive, safe to
// run twice. Upstream's user_mfa table holds the secret and recovery codes.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS boswell_two_step (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      last_used_step bigint NULL,
      failed_attempts integer NOT NULL DEFAULT 0,
      window_started_at timestamptz NULL,
      locked_until timestamptz NULL
    )
  `.execute(db);
}

// Never run by the app. Written for completeness; a rollback is a manual decision.
export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS boswell_two_step`.execute(db);
}
