// BoswellOS connectors (AGPL-3.0).
import { AttachmentTextIndexer } from './attachment-indexer';
import { fakeDb } from './fake-db';
import { extractAttachmentText, ExtractError } from './attachment-text';
import { ExtractAbortedError } from './extract-runner';

const ID = '11111111-1111-4111-8111-111111111111';
const row = (over: any = {}) => ({ id: ID, path: 'a/b/file', ext: '.txt', kind: 'file', tpl: null, gone: null, ...over });

function make(rowFor: any, read: jest.Mock, failFirstStore = false, extract: any = extractAttachmentText) {
  let stores = 0;
  const { db, seen } = fakeDb((q) => {
    if (/from attachments where id =/.test(q.sql)) return rowFor ? [rowFor] : [];
    if (/^update attachments/.test(q.sql)) {
      stores++;
      if (failFirstStore && stores === 1) throw new Error('string is too long for tsvector (1200000 bytes, max 1048575 bytes)');
    }
    return [];
  }, { camel: false });
  const warn = jest.fn();
  return { indexer: new AttachmentTextIndexer(db, { read }, { warn }, extract), seen, warn };
}

describe('AttachmentTextIndexer.indexAttachment', () => {
  it('reads the file, stores text_content, tsv and indexed_at', async () => {
    const read = jest.fn(async () => Buffer.from('zorblax gadget'));
    const { indexer, seen } = make(row(), read);
    expect(await indexer.indexAttachment(ID)).toBe('indexed');
    expect(read).toHaveBeenCalledWith('a/b/file');
    const upd = seen.find((q) => /^update attachments/.test(q.sql))!;
    expect(upd.sql).toMatch(/set text_content = \$1::text, tsv = to_tsvector\('english', f_unaccent\(substring\(\$2::text, 1, \$3::int\)\)\), indexed_at = now\(\)/);
    expect(upd.parameters[0]).toBe('zorblax gadget');
  });

  it('marks a file with no text as done, with null text', async () => {
    const { indexer, seen } = make(row(), jest.fn(async () => Buffer.from('   ')));
    expect(await indexer.indexAttachment(ID)).toBe('empty');
    expect(seen.find((q) => /^update attachments/.test(q.sql))!.sql).toMatch(/text_content = null, tsv = null, indexed_at = now\(\)/);
  });

  it('skips avatars, templates, trashed files and other types without reading them', async () => {
    for (const r of [row({ kind: 'avatar' }), row({ tpl: 'x' }), row({ ext: '.csv' })]) {
      const read = jest.fn();
      const { indexer } = make(r, read);
      expect(await indexer.indexAttachment(ID)).toBe('skipped');
      expect(read).not.toHaveBeenCalled();
    }
    const { indexer } = make(row({ gone: new Date() }), jest.fn());
    expect(await indexer.indexAttachment(ID)).toBe('missing');
    expect(await make(null, jest.fn()).indexer.indexAttachment(ID)).toBe('missing');
  });

  it('a parse or read failure is logged by id, returned as failed, never thrown', async () => {
    const read = jest.fn(async () => { throw new Error('disk gone'); });
    const { indexer, warn } = make(row(), read);
    expect(await indexer.indexAttachment(ID)).toBe('failed');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(ID));
    const bad = make(row({ ext: '.docx' }), jest.fn(async () => Buffer.from('not a zip')));
    expect(await bad.indexer.indexAttachment(ID)).toBe('failed');
  });

  it('retries with less text when the tsvector is too big', async () => {
    const { indexer, seen } = make(row(), jest.fn(async () => Buffer.from('hello world')), true);
    expect(await indexer.indexAttachment(ID)).toBe('indexed');
    const updates = seen.filter((q) => /^update attachments/.test(q.sql));
    expect(updates).toHaveLength(2);
    expect(updates[1].parameters[2]).toBe(200_000);
  });
});

describe('AttachmentTextIndexer: files that cannot be read in time', () => {
  const marked = (seen: any[]) =>
    seen.filter((q) => /^update attachments/.test(q.sql) && /text_content = null, tsv = null, indexed_at = now\(\)/.test(q.sql));

  it('a timeout or dead worker marks the file attempted (no text), logs the id, returns abandoned', async () => {
    for (const err of [new ExtractAbortedError('timeout', 'extraction timed out'), new ExtractAbortedError('crash', 'worker died')]) {
      const { indexer, seen, warn } = make(row({ ext: '.pdf' }), jest.fn(async () => Buffer.from('x')), false, async () => { throw err; });
      expect(await indexer.indexAttachment(ID)).toBe('abandoned');
      expect(marked(seen)).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(ID));
    }
  });

  it('a too-large file (input or inflated) is marked attempted too, never thrown', async () => {
    const { indexer, seen } = make(row({ ext: '.docx' }), jest.fn(async () => Buffer.from('x')), false, async () => { throw new ExtractError('too_large', 'zip'); });
    expect(await indexer.indexAttachment(ID)).toBe('abandoned');
    expect(marked(seen)).toHaveLength(1);
  });

  it('the stored size is checked before the file is even read', async () => {
    const read = jest.fn();
    const { indexer, seen } = make(row({ ext: '.txt', size: String(6 * 1024 * 1024) }), read);
    expect(await indexer.indexAttachment(ID)).toBe('abandoned');
    expect(read).not.toHaveBeenCalled();
    expect(marked(seen)).toHaveLength(1);
  });

  it('an ordinary parse error is not marked, so a fixed file can be retried', async () => {
    const { indexer, seen } = make(row({ ext: '.docx' }), jest.fn(async () => Buffer.from('not a zip')));
    expect(await indexer.indexAttachment(ID)).toBe('failed');
    expect(marked(seen)).toHaveLength(0);
  });
});

describe('AttachmentTextIndexer backfill queries', () => {
  it('only asks for live, unindexed, indexable files after the cursor', async () => {
    const { db, seen } = fakeDb(() => [], { camel: false });
    const indexer = new AttachmentTextIndexer(db, { read: jest.fn() });
    await indexer.nextBatch(ID, 25);
    const q = seen[0];
    expect(q.sql).toMatch(/type = 'file' and deleted_at is null and template_id is null/);
    expect(q.sql).toMatch(/indexed_at is null/);
    expect(q.sql).toMatch(/= any\(\$1::text\[\]\)/);
    expect(q.sql).toMatch(/order by id limit/);
    expect(q.parameters[0]).toEqual(['.pdf', '.docx', '.xlsx', '.txt', '.md', '.markdown']);
  });
  it('countPending groups by type', async () => {
    const { db } = fakeDb(() => [{ ext: '.pdf', n: '3' }, { ext: '.txt', n: '1' }], { camel: false });
    expect(await new AttachmentTextIndexer(db, { read: jest.fn() }).countPending()).toEqual({ '.pdf': 3, '.txt': 1 });
  });
});
