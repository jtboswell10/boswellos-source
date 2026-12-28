import { type Kysely, sql } from 'kysely';

// BoswellOS migration. Tracked in its own table (boswell_migrations) so it
// never interleaves with upstream Docmost migrations.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('boswell_bot_writes')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('workspace_id', 'uuid', (col) => col.notNull())
    .addColumn('user_id', 'uuid', (col) => col.notNull())
    .addColumn('user_name', 'text')
    .addColumn('api_key_id', 'uuid')
    .addColumn('route', 'text', (col) => col.notNull())
    .addColumn('outcome', 'text', (col) => col.notNull())
    .addColumn('target_ids', 'jsonb', (col) =>
      col.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createIndex('boswell_bot_writes_workspace_created_idx')
    .ifNotExists()
    .on('boswell_bot_writes')
    .columns(['workspace_id', 'created_at'])
    .execute();

  await db.schema
    .createIndex('boswell_bot_writes_user_created_idx')
    .ifNotExists()
    .on('boswell_bot_writes')
    .columns(['user_id', 'created_at'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('boswell_bot_writes').ifExists().execute();
}
