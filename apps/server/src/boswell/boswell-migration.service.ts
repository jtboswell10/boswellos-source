// BoswellOS: runs our own migrations, tracked separately from upstream's so
// future upstream merges never see out-of-order migration names.
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import * as path from 'path';
import { promises as fs } from 'fs';
import { FileMigrationProvider, Migrator } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';

export const BOSWELL_MIGRATION_TABLE = 'boswell_migrations';
export const BOSWELL_MIGRATION_LOCK_TABLE = 'boswell_migrations_lock';

export function createBoswellMigrator(db: KyselyDB | any) {
  return new Migrator({
    db,
    migrationTableName: BOSWELL_MIGRATION_TABLE,
    migrationLockTableName: BOSWELL_MIGRATION_LOCK_TABLE,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: path.join(__dirname, 'migrations'),
    }),
  });
}

@Injectable()
export class BoswellMigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger('BoswellMigrations');

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async onApplicationBootstrap() {
    for (let attempt = 1; attempt <= 10; attempt++) {
      const { error, results } = await createBoswellMigrator(
        this.db,
      ).migrateToLatest();
      results?.forEach((r) =>
        this.logger.log(`Migration ${r.migrationName}: ${r.status}`),
      );
      if (!error) return;
      this.logger.error(
        `BoswellOS migrations failed (attempt ${attempt}): ${(error as any)?.message ?? error}`,
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
    this.logger.error(
      'BoswellOS migrations did not run; the bot write log and databases are unavailable until the app restarts (databases answer 503)',
    );
  }
}
