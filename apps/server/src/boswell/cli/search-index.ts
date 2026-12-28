/* BoswellOS connectors (AGPL-3.0). Backfill of text inside attached files.
 *
 *   boswell:search-index [--dry-run] [--limit <n>] [--batch <n>]
 *
 * Reads PDF, .docx, .xlsx, .txt and .md attachments that have no indexed_at
 * yet and fills attachments.text_content and attachments.tsv. Resumable: a
 * file that is done carries indexed_at, so a second run only does the rest.
 * A file that cannot be parsed is logged by attachment id and skipped (it is
 * tried again on the next run). Prints counts only, never file names.
 *
 * --dry-run  count what is waiting, by file type, and change nothing.
 *
 * Dev:  pnpm --filter server boswell:search-index --dry-run
 * Prod: docker exec <app> node dist/boswell/cli/search-index.js --dry-run
 */
import * as dotenv from 'dotenv';
import { Kysely } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import { ConfigService } from '@nestjs/config';
import postgres = require('postgres');
import { envPath, normalizePostgresUrl } from '../../common/helpers';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { storageDriverConfigProvider } from '../../integrations/storage/providers/storage.provider';
import { AzureDriver, LocalDriver, S3Driver } from '../../integrations/storage/drivers';
import { StorageOption } from '../../integrations/storage/interfaces';
import { AttachmentTextIndexer, FileReader } from '../search/attachment-indexer';
import { parseArgs } from './bot';

dotenv.config({ path: envPath, quiet: true } as any);

function fail(msg: string): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
}

export function numberArg(v: unknown, fallback: number, max: number): number {
  if (typeof v !== 'string') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) fail(`bad number "${v}"`);
  return Math.min(n, max);
}

async function storageReader(): Promise<FileReader> {
  const env = new EnvironmentService(new ConfigService());
  const cfg: any = await storageDriverConfigProvider.useFactory(env);
  switch (cfg.driver) {
    case StorageOption.LOCAL:
      return new LocalDriver(cfg.config);
    case StorageOption.S3:
      return new S3Driver(cfg.config);
    case StorageOption.AZURE:
      return new AzureDriver(cfg.config);
    default:
      return fail(`unknown storage driver ${cfg.driver}`);
  }
}

export async function run(
  indexer: AttachmentTextIndexer,
  args: Record<string, string | boolean>,
  out: (s: string) => void,
) {
  if (args['dry-run']) {
    const pending = await indexer.countPending();
    const total = Object.values(pending).reduce((a, b) => a + b, 0);
    out(`dry run: ${total} file${total === 1 ? '' : 's'} waiting\n`);
    for (const [ext, n] of Object.entries(pending)) out(`  ${ext}: ${n}\n`);
    return;
  }
  const batch = numberArg(args.batch, 25, 200);
  const limit = numberArg(args.limit, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  const counts: Record<string, number> = {
    indexed: 0,
    abandoned: 0,
    empty: 0,
    skipped: 0,
    missing: 0,
    failed: 0,
  };
  let after: string | null = null;
  let seen = 0;
  while (seen < limit) {
    const rows = await indexer.nextBatch(after, Math.min(batch, limit - seen));
    if (rows.length === 0) break;
    for (const row of rows.slice(0, limit - seen)) {
      counts[await indexer.indexAttachment(row.id)]++;
      after = row.id;
      seen++;
    }
  }
  out(
    `done: ${seen} looked at; indexed ${counts.indexed}, no text ${counts.empty}, skipped ${counts.skipped}, missing ${counts.missing}, abandoned ${counts.abandoned}, failed ${counts.failed}\n`,
  );
}

async function main() {
  const { cmd, args } = parseArgs(['run', ...process.argv.slice(2)]);
  void cmd;
  if (!process.env.DATABASE_URL) fail('DATABASE_URL is not set');
  const pg = postgres(normalizePostgresUrl(process.env.DATABASE_URL), {
    max: 1,
    onnotice: () => {},
  });
  const db = new Kysely<any>({ dialect: new PostgresJSDialect({ postgres: pg }) });
  try {
    const reader = args['dry-run'] ? { read: async () => Buffer.alloc(0) } : await storageReader();
    const indexer = new AttachmentTextIndexer(db, reader, {
      warn: (m) => process.stderr.write(m + '\n'),
    });
    await run(indexer, args, (s) => process.stdout.write(s));
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main().catch((err) => fail(err?.message ?? String(err)));
}
