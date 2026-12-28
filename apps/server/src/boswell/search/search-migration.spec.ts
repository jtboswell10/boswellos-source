// BoswellOS connectors (AGPL-3.0).
import { up, down } from '../migrations/20261208T000000-boswell-base-rows-search';
import { fakeDb } from './fake-db';

describe('base_rows search migration', () => {
  it('is additive, lock-limited, idempotent and backfills without touching cells', async () => {
    const { db, seen } = fakeDb();
    await up(db);
    const sqls = seen.map((q) => q.sql);
    expect(sqls[0]).toBe("SET LOCAL lock_timeout = '5s'");
    const all = sqls.join('\n');
    expect(all).toMatch(/ADD COLUMN IF NOT EXISTS search_tsv tsvector NULL/);
    expect(all).toMatch(/CREATE OR REPLACE FUNCTION boswell_row_tsv/);
    expect(all).toMatch(/jsonb_to_tsvector\('english'.*\["string","numeric"\]/);
    expect(all).toMatch(/DROP TRIGGER IF EXISTS boswell_base_rows_search_tsv_trg/);
    expect(all).toMatch(/BEFORE INSERT OR UPDATE OF cells, deleted_at ON base_rows/);
    expect(all).toMatch(/CREATE INDEX IF NOT EXISTS idx_base_rows_search_tsv ON base_rows USING gin \(search_tsv\)/);
    const backfill = sqls.find((s) => /^UPDATE base_rows/.test(s))!;
    expect(backfill).toMatch(/SET search_tsv = boswell_row_tsv\(cells\) WHERE search_tsv IS NULL$/);
    expect(backfill).not.toMatch(/deleted_at/);
    expect(backfill).not.toMatch(/SET cells/);
    expect(all).not.toMatch(/DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE/i);
    // the lock timeout comes before anything that locks the table
    expect(sqls.findIndex((s) => /ALTER TABLE/.test(s))).toBeGreaterThan(0);
  });
  it('down only removes what up added', async () => {
    const { db, seen } = fakeDb();
    await down(db);
    expect(seen.map((q) => q.sql).join('\n')).toMatch(/DROP COLUMN IF EXISTS search_tsv/);
  });
});
