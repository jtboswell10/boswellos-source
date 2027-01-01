// BoswellOS layout (AGPL-3.0).
import { type Kysely, sql } from 'kysely';

// Private spaces are now called "My private space". One its owner renamed keeps
// its name. Safe to run twice.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`UPDATE spaces SET name = 'My private space' WHERE is_personal = true AND name = 'Private'`.execute(db);
}

// Never run by the app. Written for completeness; a rollback is a manual decision.
export async function down(db: Kysely<any>): Promise<void> {
  await sql`SET LOCAL lock_timeout = '5s'`.execute(db);
  await sql`UPDATE spaces SET name = 'Private' WHERE is_personal = true AND name = 'My private space'`.execute(db);
}
