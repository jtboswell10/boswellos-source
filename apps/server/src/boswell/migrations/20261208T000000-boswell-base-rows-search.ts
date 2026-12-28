// BoswellOS connectors (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// Search over database rows: base_rows.search_tsv holds the text and number
// values of `cells` (keys and option ids are not words and stay out of it).
// A trigger keeps it current on insert, on any change to cells, and when deleted_at
// changes (so a restored row is searchable), and the backfill covers trashed rows too. Additive and
// safe to run twice: nullable column (no table rewrite), CREATE OR REPLACE and
// IF NOT EXISTS everywhere, and one plain backfill of about 15,000 rows that
// only touches rows still without a vector.
export async function up(db: Kysely<any>): Promise<void> {
  // The migrator runs this inside a transaction. Give up on a table lock
  // after 5 seconds instead of queueing writes behind us; the startup service
  // retries the migration.
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);

  await sql`
    ALTER TABLE base_rows ADD COLUMN IF NOT EXISTS search_tsv tsvector NULL
  `.execute(db);

  // Neither function raises: a row whose vector cannot be built (too much
  // text for a tsvector) gets none and stays out of search.
  await sql`
    CREATE OR REPLACE FUNCTION boswell_row_tsv(c jsonb) RETURNS tsvector AS $$
    BEGIN
      RETURN jsonb_to_tsvector('english', COALESCE(c, '{}'::jsonb), '["string","numeric"]'::jsonb);
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql IMMUTABLE
  `.execute(db);

  await sql`
    CREATE OR REPLACE FUNCTION boswell_base_rows_search_tsv() RETURNS trigger AS $$
    BEGIN
      NEW.search_tsv := boswell_row_tsv(NEW.cells);
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `.execute(db);

  await sql`DROP TRIGGER IF EXISTS boswell_base_rows_search_tsv_trg ON base_rows`.execute(db);
  await sql`
    CREATE TRIGGER boswell_base_rows_search_tsv_trg
      BEFORE INSERT OR UPDATE OF cells, deleted_at ON base_rows
      FOR EACH ROW EXECUTE FUNCTION boswell_base_rows_search_tsv()
  `.execute(db);

  // Backfill, only rows without a vector, so a second run does almost nothing.
  // It does not touch cells, so the trigger and updated_at stay out of it.
  await sql`
    UPDATE base_rows SET search_tsv = boswell_row_tsv(cells) WHERE search_tsv IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_base_rows_search_tsv
      ON base_rows USING gin (search_tsv)
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_base_rows_search_tsv`.execute(db);
  await sql`DROP TRIGGER IF EXISTS boswell_base_rows_search_tsv_trg ON base_rows`.execute(db);
  await sql`DROP FUNCTION IF EXISTS boswell_base_rows_search_tsv()`.execute(db);
  await sql`DROP FUNCTION IF EXISTS boswell_row_tsv(jsonb)`.execute(db);
  await sql`ALTER TABLE base_rows DROP COLUMN IF EXISTS search_tsv`.execute(db);
}
