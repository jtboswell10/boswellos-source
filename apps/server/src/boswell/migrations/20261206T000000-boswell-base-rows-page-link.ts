import { type Kysely, sql } from 'kysely';

// BoswellOS databases: a row can have its own page. Additive and idempotent,
// safe on the live database (nullable column, no rewrite, no backfill).
export async function up(db: Kysely<any>): Promise<void> {
  // The migrator runs this inside a transaction. Give up on the table lock
  // after 5 seconds (a running backup can hold it) instead of waiting, which
  // would queue page writes behind us. The startup service retries.
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);

  await sql`
    ALTER TABLE base_rows
      ADD COLUMN IF NOT EXISTS boswell_page_id uuid NULL
      REFERENCES pages(id) ON DELETE SET NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_base_rows_boswell_page
      ON base_rows (boswell_page_id)
      WHERE boswell_page_id IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_base_rows_boswell_page`.execute(db);
  await sql`ALTER TABLE base_rows DROP COLUMN IF EXISTS boswell_page_id`.execute(db);
}
