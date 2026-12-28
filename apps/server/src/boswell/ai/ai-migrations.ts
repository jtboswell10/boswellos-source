// BoswellOS AI panel (AGPL-3.0). Our own migrations, tracked in their own
// table so upstream Docmost migration ordering is never affected.
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Kysely, Migration, MigrationProvider, Migrator, sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';

export const AI_MIGRATION_TABLE = 'boswell_ai_migrations';
export const AI_MIGRATION_LOCK_TABLE = 'boswell_ai_migrations_lock';

const migrations: Record<string, Migration> = {
  '20261205T000000-boswell-ai': {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable('boswell_ai_chats')
        .ifNotExists()
        .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_uuid_v7()`))
        .addColumn('workspace_id', 'uuid', (c) =>
          c.references('workspaces.id').onDelete('cascade').notNull(),
        )
        .addColumn('user_id', 'uuid', (c) =>
          c.references('users.id').onDelete('cascade').notNull(),
        )
        .addColumn('title', 'varchar', (c) => c)
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .execute();
      await db.schema
        .createIndex('idx_boswell_ai_chats_user')
        .ifNotExists()
        .on('boswell_ai_chats')
        .columns(['workspace_id', 'user_id', 'updated_at'])
        .execute();

      await db.schema
        .createTable('boswell_ai_messages')
        .ifNotExists()
        .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_uuid_v7()`))
        .addColumn('chat_id', 'uuid', (c) =>
          c.references('boswell_ai_chats.id').onDelete('cascade').notNull(),
        )
        .addColumn('workspace_id', 'uuid', (c) => c.notNull())
        .addColumn('user_id', 'uuid', (c) => c.notNull())
        .addColumn('role', 'varchar', (c) => c.notNull())
        .addColumn('content', 'text', (c) => c.notNull().defaultTo(''))
        .addColumn('api_content', 'jsonb', (c) => c.notNull())
        .addColumn('model', 'varchar', (c) => c)
        .addColumn('page_id', 'uuid', (c) => c)
        .addColumn('actions', 'jsonb', (c) => c)
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .execute();
      await db.schema
        .createIndex('idx_boswell_ai_messages_chat')
        .ifNotExists()
        .on('boswell_ai_messages')
        .columns(['chat_id', 'created_at'])
        .execute();

      // Money is float8: Docmost's postgres driver parses NUMERIC with
      // parseInt, which would drop the cents.
      // Usage rows are kept even if a chat or user is deleted, for the books.
      await db.schema
        .createTable('boswell_ai_usage')
        .ifNotExists()
        .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_uuid_v7()`))
        .addColumn('workspace_id', 'uuid', (c) => c.notNull())
        .addColumn('user_id', 'uuid', (c) => c.notNull())
        .addColumn('chat_id', 'uuid', (c) => c)
        .addColumn('model', 'varchar', (c) => c.notNull())
        .addColumn('input_tokens', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('output_tokens', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('cache_read_tokens', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('cache_write_tokens', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('cost_usd', 'float8', (c) => c.notNull().defaultTo(0))
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .execute();
      await db.schema
        .createIndex('idx_boswell_ai_usage_ws_time')
        .ifNotExists()
        .on('boswell_ai_usage')
        .columns(['workspace_id', 'created_at'])
        .execute();
      await db.schema
        .createIndex('idx_boswell_ai_usage_user_time')
        .ifNotExists()
        .on('boswell_ai_usage')
        .columns(['user_id', 'created_at'])
        .execute();

      await db.schema
        .createTable('boswell_ai_settings')
        .ifNotExists()
        .addColumn('workspace_id', 'uuid', (c) =>
          c.primaryKey().references('workspaces.id').onDelete('cascade'),
        )
        .addColumn('org_monthly_cap_usd', 'float8', (c) => c.notNull())
        .addColumn('default_user_cap_usd', 'float8', (c) => c.notNull())
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .execute();

      await db.schema
        .createTable('boswell_ai_user_caps')
        .ifNotExists()
        .addColumn('workspace_id', 'uuid', (c) =>
          c.references('workspaces.id').onDelete('cascade').notNull(),
        )
        .addColumn('user_id', 'uuid', (c) =>
          c.references('users.id').onDelete('cascade').notNull(),
        )
        .addColumn('monthly_cap_usd', 'float8', (c) => c.notNull())
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .addPrimaryKeyConstraint('boswell_ai_user_caps_pk', ['workspace_id', 'user_id'])
        .execute();
    },
    async down(db: Kysely<any>) {
      for (const t of [
        'boswell_ai_user_caps',
        'boswell_ai_settings',
        'boswell_ai_usage',
        'boswell_ai_messages',
        'boswell_ai_chats',
      ]) {
        await db.schema.dropTable(t).ifExists().execute();
      }
    },
  },
};

const provider: MigrationProvider = {
  getMigrations: async () => migrations,
};

export function createAiMigrator(db: KyselyDB | Kysely<any>) {
  return new Migrator({
    db: db as Kysely<any>,
    provider,
    migrationTableName: AI_MIGRATION_TABLE,
    migrationLockTableName: AI_MIGRATION_LOCK_TABLE,
  });
}

@Injectable()
export class AiMigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger('BoswellAiMigrations');

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async onApplicationBootstrap() {
    for (let attempt = 1; attempt <= 10; attempt++) {
      const { error, results } = await createAiMigrator(this.db).migrateToLatest();
      results?.forEach((r) =>
        this.logger.log(`Migration ${r.migrationName}: ${r.status}`),
      );
      if (!error) return;
      this.logger.error(
        `AI migrations failed (attempt ${attempt}): ${(error as any)?.message ?? error}`,
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
    this.logger.error('AI migrations did not run; the AI panel will not work');
  }
}
