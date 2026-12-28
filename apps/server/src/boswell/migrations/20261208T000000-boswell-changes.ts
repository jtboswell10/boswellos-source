// BoswellOS connectors (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// Change feed and watches. Two new tables only: additive, safe to run twice
// (IF NOT EXISTS everywhere), nothing existing is touched or rewritten.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS boswell_changes (
      seq bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id uuid NOT NULL,
      kind text NOT NULL,
      page_id uuid NOT NULL,
      row_id uuid NULL,
      actor_id uuid NULL,
      actor_is_bot boolean NOT NULL DEFAULT false,
      title text NULL,
      detail jsonb NULL
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_changes_workspace_seq
      ON boswell_changes (workspace_id, seq)
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_changes_page_seq
      ON boswell_changes (page_id, seq)
  `.execute(db);
  // The daily prune walks by age.
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_changes_at
      ON boswell_changes (at)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS boswell_watches (
      id uuid PRIMARY KEY DEFAULT gen_uuid_v7(),
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      target_page_id uuid NOT NULL,
      kinds text[] NOT NULL DEFAULT '{}',
      instruction text NOT NULL,
      actor text NOT NULL CHECK (actor IN ('ammon', 'grok')),
      active boolean NOT NULL DEFAULT true,
      last_seq bigint NOT NULL DEFAULT 0,
      created_by uuid NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_watches_workspace
      ON boswell_watches (workspace_id, active)
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS idx_boswell_watches_page
      ON boswell_watches (target_page_id)
  `.execute(db);
}

// Never run by the app. Written for completeness; the contract says delete
// nothing, so a rollback is a manual decision.
export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS boswell_watches`.execute(db);
  await sql`DROP TABLE IF EXISTS boswell_changes`.execute(db);
}
