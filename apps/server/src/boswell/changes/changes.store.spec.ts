// BoswellOS connectors (AGPL-3.0). The SQL, compiled for Postgres and read
// back: batching, parameters (never values pasted into text), the filters.
import { Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { ChangeStore, StoredChange } from './changes.store';
import { up } from '../migrations/20261208T000000-boswell-changes';

const WS = '00000000-0000-4000-8000-000000000001';
const SP = '00000000-0000-4000-8000-000000000002';
const PG = '00000000-0000-4000-8000-000000000003';
const W1 = '00000000-0000-4000-8000-0000000000d1';

interface Logged { sql: string; params: readonly unknown[] }

function fake(rowsFor: (sql: string) => any[] = () => []) {
  const log: Logged[] = [];
  const driver: any = {
    init: async () => {},
    acquireConnection: async () => ({
      executeQuery: async (q: any) => {
        log.push({ sql: q.sql.replace(/\s+/g, ' ').trim(), params: q.parameters });
        return { rows: rowsFor(q.sql) };
      },
      streamQuery: async function* () {},
    }),
    beginTransaction: async () => {},
    commitTransaction: async () => {},
    rollbackTransaction: async () => {},
    releaseConnection: async () => {},
    destroy: async () => {},
  };
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { db, log, store: new ChangeStore(db as any) };
}

const stored = (i: number, over: Partial<StoredChange> = {}): StoredChange => ({
  at: new Date('2026-12-08T10:00:00Z'), workspaceId: WS, spaceId: SP, kind: 'row.created', pageId: PG,
  rowId: null, actorId: null, actorIsBot: false, title: `Title ${i}`, detailJson: JSON.stringify({ columns: ['Name'] }), ...over,
});

describe('boswell_changes migration', () => {
  it('creates both tables and the indexes with IF NOT EXISTS, never drops or alters', async () => {
    const { db, log } = fake();
    await up(db);
    const all = log.map((l) => l.sql).join('\n');
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS boswell_changes/);
    expect(all).toMatch(/seq bigserial PRIMARY KEY/);
    expect(all).toMatch(/CREATE TABLE IF NOT EXISTS boswell_watches/);
    expect(all).toMatch(/CHECK \(actor IN \('ammon', 'grok'\)\)/);
    expect(all).toMatch(/CREATE INDEX IF NOT EXISTS idx_boswell_changes_workspace_seq ON boswell_changes \(workspace_id, seq\)/);
    expect(all).toMatch(/CREATE INDEX IF NOT EXISTS idx_boswell_changes_page_seq ON boswell_changes \(page_id, seq\)/);
    expect(all).not.toMatch(/DROP |ALTER |DELETE FROM|UPDATE /i);
    // every statement is one that can run twice
    for (const l of log) expect(l.sql).toMatch(/IF NOT EXISTS/);
    // run twice: same statements again, no error
    await up(db);
    expect(log).toHaveLength(14);
  });
});

describe('insertMany', () => {
  it('writes a bulk import as a few statements, values as parameters only', async () => {
    const { store, log } = fake();
    await store.insertMany(Array.from({ length: 1200 }, (_, i) => stored(i)));
    expect(log).toHaveLength(3); // 500 + 500 + 200
    expect(log[0].sql).toMatch(/^insert into boswell_changes \(at, workspace_id, space_id, kind, page_id, row_id, actor_id, actor_is_bot, title, detail\) values/);
    expect(log[0].params).toHaveLength(500 * 10);
    expect(log[2].params).toHaveLength(200 * 10);
    expect(log[0].sql).not.toMatch(/Title|Name/);
    expect(log[0].sql.match(/::uuid/g)!.length).toBe(500 * 5);
    expect(log[0].sql).toMatch(/::text::jsonb/);
  });

  it('null row, actor and detail go as null parameters', async () => {
    const { store, log } = fake();
    await store.insertMany([stored(1, { rowId: null, actorId: null, detailJson: null, title: null })]);
    expect(log[0].params).toEqual(['2026-12-08T10:00:00.000Z', WS, SP, 'row.created', PG, null, null, false, null, null]);
  });

  it('an empty batch writes nothing', async () => {
    const { store, log } = fake();
    await store.insertMany([]);
    expect(log).toHaveLength(0);
  });
});

describe('prune', () => {
  it('deletes only rows older than the cutoff, a bounded batch at a time, oldest first', async () => {
    const { store, log } = fake(() => [{ seq: '1' }, { seq: '2' }]);
    const n = await store.pruneBefore(new Date('2026-09-09T12:00:00Z'), 5000);
    expect(n).toBe(2);
    expect(log[0].sql).toMatch(/^delete from boswell_changes where seq in \(select seq from boswell_changes where at < \$1::timestamptz order by seq limit \$2\) returning seq$/);
    expect(log[0].params).toEqual(['2026-09-09T12:00:00.000Z', 5000]);
  });
});

describe('list', () => {
  const base = { workspaceId: WS, spaceIds: [SP], order: 'asc' as const, limit: 10 };

  it('always scopes to the workspace and the spaces given, uses the seq index order', async () => {
    const { store, log } = fake();
    await store.list({ ...base, afterSeq: 5 });
    expect(log[0].sql).toMatch(/where c\.workspace_id = \$1::uuid and p\.space_id = any\(\$2::uuid\[\]\) and c\.seq > \$3 order by c\.seq asc limit \$4/);
    expect(log[0].params).toEqual([WS, [SP], 5, 10]);
  });

  it('adds only the filters asked for, as parameters', async () => {
    const { store, log } = fake();
    await store.list({ ...base, space: 'general', pageId: PG, kinds: ['row.created', 'row.updated'], afterSeq: 0 });
    expect(log[0].sql).toMatch(/\(p\.space_id::text = \$3 or s\.slug = \$4\)/);
    expect(log[0].sql).toMatch(/c\.page_id = \$5::uuid/);
    expect(log[0].sql).toMatch(/c\.kind = any\(\$6::text\[\]\)/);
    expect(log[0].params).toContain('general');
    expect(log[0].sql).not.toMatch(/general/);
  });

  it('judges a change by the page as it is now: inner join to the live page, its space and its title', async () => {
    const { store, log } = fake();
    await store.list({ ...base, afterSeq: 0 });
    const q = log[0].sql;
    expect(q).toMatch(/from boswell_changes c join pages p on p\.id = c\.page_id left join spaces s on s\.id = p\.space_id/);
    expect(q).toMatch(/select c\.seq::text as seq, c\.at, c\.kind, p\.space_id,/);
    expect(q).toMatch(/c\.actor_is_bot, p\.title, c\.detail/);
    // the stored space and title are never used for access or output
    expect(q).not.toMatch(/c\.space_id|c\.title/);
  });

  it('descending for the latest changes', async () => {
    const { store, log } = fake();
    await store.list({ ...base, order: 'desc', beforeSeq: 100 });
    expect(log[0].sql).toMatch(/c\.seq < \$3 order by c\.seq desc/);
  });

  it('maps rows: seq as number, camelCased, detail passed through, bot flag boolean', async () => {
    const { store } = fake(() => [{ seq: '12', at: new Date('2026-12-08T10:00:00Z'), kind: 'row.created', spaceId: SP, spaceSlug: 'g', pageId: PG, slugId: 'x', rowId: null, actorId: null, actorName: null, actorIsBot: null, title: 'T', detail: { columns: ['A'] } }]);
    const [c] = await store.list({ ...base });
    expect(c).toMatchObject({ seq: 12, at: '2026-12-08T10:00:00.000Z', actorIsBot: false, detail: { columns: ['A'] } });
  });
});

describe('watch SQL', () => {
  it('ack only moves forward and stays inside the workspace', async () => {
    const { store, log } = fake(() => [{ id: W1 }]);
    await store.ackWatch(WS, W1, 5);
    expect(log[0].sql).toMatch(/set last_seq = greatest\(last_seq, \$1::bigint\)/);
    expect(log[0].sql).toMatch(/where id = \$2::uuid and workspace_id = \$3::uuid/);
  });

  it('remove is an update to inactive, never a delete', async () => {
    const { store, log } = fake(() => [{ id: W1 }]);
    await store.setWatchActive(WS, W1, false);
    expect(log[0].sql).toMatch(/^update boswell_watches set active = \$1/);
    expect(log.map((l) => l.sql).join('\n')).not.toMatch(/delete from boswell_watches/i);
  });

  it('list returns who set each watch, by id and email', async () => {
    const { store, log } = fake(() => [{ id: W1, targetPageId: PG, kinds: [], instruction: 'x', actor: 'grok', active: true, lastSeq: '3', createdBy: 'u1', createdByEmail: 'a@example.test', createdAt: new Date(), updatedAt: new Date() }]);
    const [w] = await store.listWatches(WS);
    expect(log[0].sql).toMatch(/u\.email as created_by_email/);
    expect(log[0].sql).toMatch(/left join users u on u\.id = w\.created_by/);
    expect(w).toMatchObject({ createdBy: 'u1', createdByEmail: 'a@example.test', lastSeq: 3 });
  });

  it('insert keeps kinds as a text array parameter', async () => {
    const { store, log } = fake(() => [{ id: W1 }]);
    const id = await store.insertWatch({ workspaceId: WS, targetPageId: PG, kinds: ['row.created'], instruction: 'do it', actor: 'ammon', active: true, lastSeq: 9, createdBy: null });
    expect(id).toBe(W1);
    expect(log[0].sql).toMatch(/\$3::text\[\]/);
    expect(log[0].params[2]).toEqual(['row.created']);
  });
});

describe('pageBriefs', () => {
  it('splits uuids from slug ids and refuses odd strings', async () => {
    const { store, log } = fake();
    await store.pageBriefs([PG, 'abc123DEF', "x'; drop table pages;--", 'two words']);
    expect(log[0].params).toEqual([[PG], ['abc123DEF']]);
    const none = fake();
    expect(await none.store.pageBriefs(['two words'])).toEqual([]);
    expect(none.log).toHaveLength(0);
  });
});
