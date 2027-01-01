// BoswellOS layout (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// The spaces an invited person joins when they accept, chosen by the inviter.
// Additive, safe to run twice. Rows go away with the invitation or the space.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS boswell_invitation_spaces (
      invitation_id uuid NOT NULL REFERENCES workspace_invitations(id) ON DELETE CASCADE,
      space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      role varchar NOT NULL,
      PRIMARY KEY (invitation_id, space_id)
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS boswell_invitation_spaces_space_id_idx
      ON boswell_invitation_spaces (space_id)
  `.execute(db);
}

// Never run by the app. Written for completeness; a rollback is a manual decision.
export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS boswell_invitation_spaces`.execute(db);
}
