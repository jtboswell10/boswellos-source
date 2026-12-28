// BoswellOS databases (AGPL-3.0).
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { up } from '../migrations/20261206T000000-boswell-base-rows-page-link';

describe('boswell_page_id migration', () => {
  it('sets a lock timeout before the ALTER, and is additive and idempotent', async () => {
    const seen: string[] = [];
    const db = new Kysely<any>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => new PostgresIntrospector(d),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      log: (e) => {
        seen.push(e.query.sql.replace(/\s+/g, ' ').trim());
      },
    });
    await up(db);
    expect(seen[0]).toBe("SET LOCAL lock_timeout = '5s'");
    const alter = seen.findIndex((q) => /ALTER TABLE base_rows/.test(q));
    expect(alter).toBeGreaterThan(0);
    expect(seen[alter]).toMatch(/ADD COLUMN IF NOT EXISTS boswell_page_id uuid NULL/);
    expect(seen.join('\n')).toMatch(/CREATE INDEX IF NOT EXISTS/);
    expect(seen.join('\n')).not.toMatch(/DROP |DELETE FROM|UPDATE /i);
  });
});
