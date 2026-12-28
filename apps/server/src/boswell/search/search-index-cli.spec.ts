// BoswellOS connectors (AGPL-3.0).
import { run } from '../cli/search-index';

describe('boswell:search-index', () => {
  it('--dry-run prints counts by type and changes nothing', async () => {
    const indexer: any = {
      countPending: jest.fn(async () => ({ '.pdf': 2, '.docx': 1 })),
      nextBatch: jest.fn(),
      indexAttachment: jest.fn(),
    };
    let out = '';
    await run(indexer, { 'dry-run': true }, (s) => (out += s));
    expect(out).toBe('dry run: 3 files waiting\n  .pdf: 2\n  .docx: 1\n');
    expect(indexer.nextBatch).not.toHaveBeenCalled();
    expect(indexer.indexAttachment).not.toHaveBeenCalled();
  });

  it('a real run walks batches by id cursor, prints counts only, and is resumable', async () => {
    const ids = ['a', 'b', 'c'];
    const indexer: any = {
      nextBatch: jest.fn(async (after: string | null, size: number) => {
        const start = after ? ids.indexOf(after) + 1 : 0;
        return ids.slice(start, start + size).map((id) => ({ id, ext: '.pdf' }));
      }),
      indexAttachment: jest.fn(async (id: string) => (id === 'b' ? 'failed' : 'indexed')),
    };
    let out = '';
    await run(indexer, { batch: '2' }, (s) => (out += s));
    expect(out).toBe('done: 3 looked at; indexed 2, no text 0, skipped 0, missing 0, abandoned 0, failed 1\n');
    expect(indexer.nextBatch).toHaveBeenNthCalledWith(1, null, 2);
    expect(indexer.nextBatch).toHaveBeenNthCalledWith(2, 'b', 2);
  });

  it('--limit stops early', async () => {
    const indexer: any = {
      nextBatch: jest.fn(async () => [{ id: 'a', ext: '.txt' }, { id: 'b', ext: '.txt' }]),
      indexAttachment: jest.fn(async () => 'indexed'),
    };
    let out = '';
    await run(indexer, { limit: '1' }, (s) => (out += s));
    expect(indexer.indexAttachment).toHaveBeenCalledTimes(1);
    expect(out).toMatch(/^done: 1 looked at/);
  });
});
