// BoswellOS connectors (AGPL-3.0). The change log's promises: it never throws
// into or waits for the caller, it batches, it coalesces page edits, it knows
// bots, and it prunes once a day.
import { ChangeLogService, MAX_EDIT_KEYS } from './change-log.service';
import { setPageEditSink, recordPageEdit } from './change-sink';

const WS = '00000000-0000-4000-8000-000000000001';
const SP = '00000000-0000-4000-8000-000000000002';
const PG = '00000000-0000-4000-8000-000000000003';
const PG2 = '00000000-0000-4000-8000-000000000004';
const U1 = '00000000-0000-4000-8000-0000000000a1';
const U2 = '00000000-0000-4000-8000-0000000000a2';
const BOT = '00000000-0000-4000-8000-0000000000b1';
const ROW = '00000000-0000-4000-8000-0000000000c1';

function make(over: Partial<Record<string, any>> = {}) {
  const store: any = {
    inserted: [] as any[][],
    insertMany: jest.fn(async (rows: any[]) => {
      store.inserted.push(rows);
    }),
    pruneBefore: jest.fn(async () => 0),
    botUserIds: jest.fn(async () => [BOT]),
    pageBriefs: jest.fn(async () => []),
    ...over,
  };
  const svc = new ChangeLogService(store);
  let t = Date.parse('2026-12-08T12:00:00Z');
  svc.now = () => t;
  svc.flushDelayMs = 1;
  return { svc, store, advance: (ms: number) => (t += ms) };
}

const base = { workspaceId: WS, spaceId: SP, pageId: PG };

describe('record: never throws, never waits', () => {
  it('returns at once and writes nothing until flushed', async () => {
    const { svc, store } = make();
    const r = svc.record({ ...base, kind: 'page.created', actorId: U1, title: 'T' });
    expect(r).toBeUndefined();
    expect(store.insertMany).not.toHaveBeenCalled();
    await svc.flush();
    expect(store.insertMany).toHaveBeenCalledTimes(1);
    expect(store.inserted[0][0]).toMatchObject({ kind: 'page.created', pageId: PG, actorId: U1, title: 'T', actorIsBot: false });
  });

  it('flushes by itself a moment later', async () => {
    const { svc, store } = make();
    svc.record({ ...base, kind: 'page.created' });
    await new Promise((r) => setTimeout(r, 30));
    expect(store.insertMany).toHaveBeenCalledTimes(1);
  });

  it('a database that throws never reaches the caller or the flush', async () => {
    const { svc, store } = make({ insertMany: jest.fn(async () => { throw new Error('connection refused'); }) });
    expect(() => svc.record({ ...base, kind: 'page.created' })).not.toThrow();
    await expect(svc.flush()).resolves.toBeUndefined();
    expect(store.insertMany).toHaveBeenCalled();
    // and it keeps working afterwards
    store.insertMany.mockImplementation(async (rows: any[]) => { store.inserted.push(rows); });
    svc.record({ ...base, kind: 'page.moved' });
    await svc.flush();
    expect(store.inserted).toHaveLength(1);
  });

  it('a bot lookup that throws still writes the change, as not-a-bot', async () => {
    const { svc, store } = make({ botUserIds: jest.fn(async () => { throw new Error('boom'); }) });
    svc.record({ ...base, kind: 'page.moved', actorId: U1 });
    await svc.flush();
    expect(store.inserted[0][0].actorIsBot).toBe(false);
  });

  it('garbage input is skipped, not thrown', async () => {
    const { svc, store } = make();
    expect(() => svc.record(null as any)).not.toThrow();
    expect(() => svc.record({ ...base, kind: 'page.exploded' as any })).not.toThrow();
    expect(() => svc.record({ ...base, pageId: 'not-a-uuid', kind: 'page.created' })).not.toThrow();
    expect(() => svc.recordMany(undefined as any)).not.toThrow();
    await svc.flush();
    expect(store.insertMany).not.toHaveBeenCalled();
  });

  it('a throwing detail (circular) is swallowed', async () => {
    const { svc, store } = make();
    const detail: any = {};
    detail.self = detail;
    expect(() => svc.record({ ...base, kind: 'row.created', detail })).not.toThrow();
    await svc.flush();
    expect(store.insertMany).not.toHaveBeenCalled();
  });

  it('caps what it keeps in memory when the database is down', async () => {
    const { svc, store } = make();
    svc.recordMany(Array.from({ length: 25_000 }, () => ({ ...base, kind: 'row.created' as const })));
    await svc.flush();
    const written = store.inserted.flat().length;
    expect(written).toBe(20_000);
  });

  it('truncates long titles and oversized detail', async () => {
    const { svc, store } = make();
    svc.record({ ...base, kind: 'row.updated', title: 'x'.repeat(2000), detail: { columns: ['c'.repeat(9000)] } });
    await svc.flush();
    const r = store.inserted[0][0];
    expect(r.title).toHaveLength(500);
    expect(JSON.parse(r.detailJson)).toEqual({ truncated: true });
  });
});

describe('batch recording', () => {
  it('a bulk import is one batch handed to the store, not one write per row', async () => {
    const { svc, store } = make();
    svc.recordMany(Array.from({ length: 1200 }, (_, i) => ({ ...base, kind: 'row.created' as const, rowId: ROW, actorId: U1, detail: { columns: ['Name'] } })));
    await svc.flush();
    expect(store.insertMany).toHaveBeenCalledTimes(1);
    expect(store.inserted[0]).toHaveLength(1200);
    expect(store.botUserIds).toHaveBeenCalledTimes(1);
  });

  it('several record calls inside the window leave in one batch', async () => {
    const { svc, store } = make();
    svc.flushDelayMs = 20;
    for (let i = 0; i < 50; i++) svc.record({ ...base, kind: 'row.created', rowId: ROW });
    await new Promise((r) => setTimeout(r, 80));
    expect(store.insertMany).toHaveBeenCalledTimes(1);
    expect(store.inserted[0]).toHaveLength(50);
  });
});

describe('actor_is_bot', () => {
  it('is true for a user that owns an API key, false for a person, and an explicit value wins', async () => {
    const { svc, store } = make();
    svc.record({ ...base, kind: 'page.moved', actorId: BOT });
    svc.record({ ...base, kind: 'page.moved', actorId: U1 });
    svc.record({ ...base, kind: 'page.moved', actorId: U2, actorIsBot: true });
    svc.record({ ...base, kind: 'page.moved' });
    await svc.flush();
    expect(store.inserted[0].map((r: any) => r.actorIsBot)).toEqual([true, false, true, false]);
  });

  it('the bot list is cached for a minute', async () => {
    const { svc, store, advance } = make();
    svc.record({ ...base, kind: 'page.moved', actorId: BOT });
    await svc.flush();
    advance(30_000);
    svc.record({ ...base, kind: 'page.moved', actorId: BOT });
    await svc.flush();
    expect(store.botUserIds).toHaveBeenCalledTimes(1);
    advance(31_000);
    svc.record({ ...base, kind: 'page.moved', actorId: BOT });
    await svc.flush();
    expect(store.botUserIds).toHaveBeenCalledTimes(2);
  });
});

describe('a bot created a moment ago is still recognised', () => {
  it('an actor missing from a cache older than 5 seconds makes it refresh; within 5 seconds it does not', async () => {
    const NEWBOT = '00000000-0000-4000-8000-0000000000b9';
    const lists: string[][] = [[BOT], [BOT, NEWBOT]];
    const { svc, store, advance } = make({ botUserIds: jest.fn(async () => lists.shift() ?? [BOT, NEWBOT]) });
    svc.record({ ...base, kind: 'page.moved', actorId: BOT });
    await svc.flush();
    advance(2_000);
    svc.record({ ...base, kind: 'page.moved', actorId: NEWBOT });
    await svc.flush();
    expect(store.inserted[1][0].actorIsBot).toBe(false); // too soon to ask again
    advance(4_000);
    svc.record({ ...base, kind: 'page.moved', actorId: NEWBOT });
    await svc.flush();
    expect(store.inserted[2][0].actorIsBot).toBe(true);
    expect(store.botUserIds).toHaveBeenCalledTimes(2);
  });

  it('an explicit flag from the request wins over the lookup, for edits and for looked-up pages', async () => {
    const brief = { id: PG, slugId: 's', spaceId: SP, workspaceId: WS, title: 'T', creatorId: U1, isBase: false, deletedAt: null, parentPageId: null };
    const { svc, store } = make({ pageBriefs: jest.fn(async () => [brief]) });
    // BOT is on the list, U1 is not: the flag says otherwise for both
    svc.recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG, actorId: BOT, actorIsBot: false });
    svc.recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG2, actorId: U1, actorIsBot: true });
    svc.recordForPage('page.trashed', 's', WS, U1, null, { actorIsBot: true });
    await new Promise((r) => setTimeout(r, 10));
    await svc.flush();
    expect(store.inserted.flat().map((r: any) => r.actorIsBot)).toEqual([false, true, true]);
  });
});

describe('page.updated coalescing: one per page per actor per 5 minutes', () => {
  const edit = (svc: ChangeLogService, o: any = {}) => svc.recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG, title: 'T', actorId: U1, ...o });

  it('the first edit is recorded, the rest inside 5 minutes are not', async () => {
    const { svc, store, advance } = make();
    edit(svc);
    advance(60_000);
    edit(svc);
    advance(239_000);
    edit(svc); // 4:59 after the first
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(1);
    expect(store.inserted[0][0]).toMatchObject({ kind: 'page.updated', pageId: PG, actorId: U1 });
  });

  it('after 5 minutes the next edit is recorded again', async () => {
    const { svc, store, advance } = make();
    edit(svc);
    advance(5 * 60_000);
    edit(svc);
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(2);
  });

  it('a different actor or a different page is its own window', async () => {
    const { svc, store } = make();
    edit(svc);
    edit(svc, { actorId: U2 });
    edit(svc, { pageId: PG2 });
    edit(svc, { actorId: null });
    edit(svc, { actorId: null });
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(4);
  });

  it('the window is measured from the recorded edit, not from skipped ones', async () => {
    const { svc, store, advance } = make();
    edit(svc);
    for (let i = 0; i < 4; i++) {
      advance(90_000);
      edit(svc); // skipped, skipped, skipped, then 6 minutes in: recorded
    }
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(2);
  });

  it('never holds more than MAX_EDIT_KEYS pairs, even inside one window', async () => {
    const { svc } = make();
    for (let i = 0; i < MAX_EDIT_KEYS + 300; i++) edit(svc, { pageId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` });
    expect((svc as any).lastEdit.size).toBe(MAX_EDIT_KEYS);
  });

  it('forgets old windows so the map does not grow forever', async () => {
    const { svc, advance } = make();
    for (let i = 0; i < 2100; i++) edit(svc, { pageId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` });
    advance(6 * 60_000);
    edit(svc, { pageId: PG2 });
    expect((svc as any).lastEdit.size).toBeLessThan(10);
  });

  it('the module-level hook reaches the service, and does nothing without one', async () => {
    expect(() => recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG })).not.toThrow();
    const { svc, store } = make();
    svc.onModuleInit();
    recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG, actorId: U1 });
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(1);
    setPageEditSink({ recordPageEdit: () => { throw new Error('boom'); } });
    expect(() => recordPageEdit({ workspaceId: WS, spaceId: SP, pageId: PG })).not.toThrow();
    setPageEditSink(null);
  });
});

describe('recordForPage (used by the request interceptor)', () => {
  const brief = { id: PG, slugId: 's', spaceId: SP, workspaceId: WS, title: 'Plans', creatorId: U1, isBase: false, deletedAt: null, parentPageId: null };
  const settle = () => new Promise((r) => setTimeout(r, 10));

  it('looks the page up, then records with its title and space', async () => {
    const { svc, store } = make({ pageBriefs: jest.fn(async () => [brief]) });
    svc.recordForPage('page.trashed', 's', WS, U1, { x: 1 });
    await settle();
    await svc.flush();
    expect(store.inserted[0][0]).toMatchObject({ kind: 'page.trashed', pageId: PG, spaceId: SP, title: 'Plans', actorId: U1 });
  });

  it('refuses a page from another workspace, and swallows lookup errors', async () => {
    const other = make({ pageBriefs: jest.fn(async () => [{ ...brief, workspaceId: '00000000-0000-4000-8000-0000000000ff' }]) });
    other.svc.recordForPage('page.trashed', 's', WS, U1);
    await settle();
    await other.svc.flush();
    expect(other.store.insertMany).not.toHaveBeenCalled();

    const bad = make({ pageBriefs: jest.fn(async () => { throw new Error('db down'); }) });
    expect(() => bad.svc.recordForPage('page.trashed', 's', WS, U1)).not.toThrow();
    await settle();
    await bad.svc.flush();
    expect(bad.store.insertMany).not.toHaveBeenCalled();
  });

  it('with coalesce, goes through the 5 minute rule', async () => {
    const { svc, store } = make({ pageBriefs: jest.fn(async () => [brief]) });
    svc.recordForPage('page.updated', 's', WS, U1, null, { coalesce: true });
    await settle();
    svc.recordForPage('page.updated', 's', WS, U1, null, { coalesce: true });
    await settle();
    await svc.flush();
    expect(store.inserted.flat()).toHaveLength(1);
  });
});

describe('prune: 90 days, at most once a day', () => {
  it('deletes rows older than 90 days, in batches, and not again within a day', async () => {
    const { svc, store, advance } = make();
    const calls: Date[] = [];
    store.pruneBefore.mockImplementation(async (cutoff: Date) => { calls.push(cutoff); return calls.length === 1 ? 5000 : 12; });
    const n = await svc.maybePrune();
    expect(n).toBe(5012);
    expect(calls).toHaveLength(2);
    expect(calls[0].toISOString()).toBe(new Date(Date.parse('2026-12-08T12:00:00Z') - 90 * 86400_000).toISOString());
    advance(23 * 3600_000);
    expect(await svc.maybePrune()).toBe(0);
    expect(store.pruneBefore).toHaveBeenCalledTimes(2);
    advance(2 * 3600_000);
    await svc.maybePrune();
    expect(store.pruneBefore).toHaveBeenCalledTimes(3);
  });

  it('runs from a flush when due, and a failing prune never throws', async () => {
    const { svc, store } = make({ pruneBefore: jest.fn(async () => { throw new Error('locked'); }) });
    svc.record({ ...base, kind: 'page.created' });
    await expect(svc.flush()).resolves.toBeUndefined();
    expect(store.pruneBefore).toHaveBeenCalledTimes(1);
    expect(store.inserted).toHaveLength(1);
  });
});
