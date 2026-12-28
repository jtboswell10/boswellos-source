// BoswellOS connectors (AGPL-3.0).
// Reads one stored file, pulls its text, writes attachments.text_content and
// attachments.tsv. Plain class (no Nest decorators) so the backfill command
// and the queue worker share it. Raw SQL with single-word aliases, so it runs
// the same with or without the camel-case plugin.
import { Kysely, sql } from 'kysely';
import {
  ExtractError,
  INDEXABLE_EXTENSIONS,
  isIndexableExtension,
  MAX_INPUT_BYTES,
} from './attachment-text';
import { ExtractAbortedError, extractIsolated } from './extract-runner';

export interface FileReader {
  read(filePath: string): Promise<Buffer>;
}
export interface IndexLogger {
  warn(msg: string): void;
}

export type Extractor = (buffer: Buffer, ext: string) => Promise<string>;

export type IndexOutcome =
  | 'indexed'
  | 'abandoned'
  | 'empty'
  | 'skipped'
  | 'missing'
  | 'failed';

export class AttachmentTextIndexer {
  constructor(
    private readonly db: Kysely<any>,
    private readonly files: FileReader,
    private readonly log: IndexLogger = { warn: () => undefined },
    /** Runs in a worker thread with a timeout by default. */
    private readonly extract: Extractor = extractIsolated,
  ) {}

  /** Index one attachment. Never throws: a failure is logged by id. */
  async indexAttachment(attachmentId: string): Promise<IndexOutcome> {
    try {
      const res = await sql<{
        id: string;
        path: string;
        ext: string;
        kind: string | null;
        tpl: string | null;
        gone: Date | null;
        size: string | null;
      }>`select id, file_path as path, file_ext as ext, type as kind,
                template_id as tpl, deleted_at as gone, file_size::text as size
         from attachments where id = ${attachmentId}::uuid`.execute(this.db);
      const row = res.rows[0];
      if (!row || row.gone) return 'missing';
      if (row.kind !== 'file' || row.tpl || !isIndexableExtension(row.ext)) {
        return 'skipped';
      }
      const cap = MAX_INPUT_BYTES[row.ext.toLowerCase()];
      if (row.size && cap !== undefined && Number(row.size) > cap) {
        return await this.abandon(row.id, 'file too large');
      }
      const buffer = await this.files.read(row.path);
      const text = await this.extract(buffer, row.ext);
      await this.store(row.id, text);
      return text ? 'indexed' : 'empty';
    } catch (err) {
      // Too big, timed out or killed: mark it attempted (no text) so it is
      // not tried again forever. Nothing is rethrown, so the queue never loops.
      if (err instanceof ExtractAbortedError || (err instanceof ExtractError && err.code === 'too_large')) {
        return await this.abandon(attachmentId, (err as Error).message);
      }
      this.log.warn(
        `text extraction failed for attachment ${attachmentId}: ${String((err as Error)?.message ?? err).slice(0, 120)}`,
      );
      return 'failed';
    }
  }

  private async abandon(id: string, why: string): Promise<IndexOutcome> {
    this.log.warn(`text extraction abandoned for attachment ${id}: ${why.slice(0, 120)}`);
    try {
      await this.store(id, '');
    } catch (e) {
      this.log.warn(`could not mark attachment ${id} as attempted: ${String((e as Error)?.message).slice(0, 120)}`);
    }
    return 'abandoned';
  }

  private async store(id: string, text: string) {
    if (!text) {
      await sql`update attachments
                set text_content = null, tsv = null, indexed_at = now()
                where id = ${id}::uuid`.execute(this.db);
      return;
    }
    // A tsvector holds at most 1 MB of lexemes; a pathological file can pass
    // that, so retry with less text before giving up.
    for (const limit of [text.length, 200_000, 50_000]) {
      try {
        await sql`update attachments
                  set text_content = ${text}::text,
                      tsv = to_tsvector('english', f_unaccent(substring(${text}::text, 1, ${limit}::int))),
                      indexed_at = now()
                  where id = ${id}::uuid`.execute(this.db);
        return;
      } catch (err) {
        const msg = String((err as Error)?.message ?? '');
        if (!/tsvector|too long|too large/i.test(msg) || limit === 50_000) {
          throw err;
        }
      }
    }
  }

  /**
   * One page of attachments still to index, after `afterId`, oldest id first.
   * Resumable: indexed files carry indexed_at, so a second run skips them.
   */
  async nextBatch(
    afterId: string | null,
    size: number,
  ): Promise<Array<{ id: string; ext: string }>> {
    const res = await sql<{ id: string; ext: string }>`
      select id, file_ext as ext from attachments
      where type = 'file' and deleted_at is null and template_id is null
        and page_id is not null and indexed_at is null
        and lower(file_ext) = any(${INDEXABLE_EXTENSIONS}::text[])
        and (${afterId}::uuid is null or id > ${afterId}::uuid)
      order by id limit ${size}`.execute(this.db);
    return res.rows;
  }

  /** Counts by file type still to index (for --dry-run). */
  async countPending(): Promise<Record<string, number>> {
    const res = await sql<{ ext: string; n: string }>`
      select lower(file_ext) as ext, count(*)::text as n from attachments
      where type = 'file' and deleted_at is null and template_id is null
        and page_id is not null and indexed_at is null
        and lower(file_ext) = any(${INDEXABLE_EXTENSIONS}::text[])
      group by 1 order by 1`.execute(this.db);
    const out: Record<string, number> = {};
    for (const r of res.rows) out[r.ext] = Number(r.n);
    return out;
  }
}
