// BoswellOS connectors (AGPL-3.0). The database hooks into the change feed:
// what is noted for each kind of write, that it carries column NAMES and row
// ids but never a cell value, and that a broken feed cannot fail a write.
import { TablesService } from './tables.service';

const PAGE = { id: 'pg', spaceId: 'sp', workspaceId: 'ws', isBase: true, title: 'Contacts' };
const CTX: any = { user: { id: 'u1' }, workspace: { id: 'ws' }, canWrite: true };
const SECRET = 'SECRET-CELL-VALUE-123';
const R1 = '00000000-0000-4000-8000-0000000000c1';
const R2 = '00000000-0000-4000-8000-0000000000c2';

function make(changes: any) {
  const props: any[] = [
    { id: 'name0001', pageId: 'pg', name: 'Name', type: 'text', position: 'a0', isPrimary: true, typeOptions: {} },
    { id: 'amnt0001', pageId: 'pg', name: 'Amount', type: 'number', position: 'a1', isPrimary: false, typeOptions: {} },
  ];
  const repo: any = {
    db: { transaction: () => ({ execute: (cb: any) => cb({}) }) },
    lockPage: async () => {},
    properties: async () => props,
    insertProperty: async (_t: any, p: any) => props.push(p),
    updateProperty: async (_t: any, _p: any, id: string, patch: any) => Object.assign(props.find((x) => x.id === id), patch),
    softDeleteProperty: async () => {},
    bumpSchema: async () => {},
    aliveRowIds: async (_t: any, _p: any, ids: string[]) => new Set(ids),
    updateRows: async () => {},
    insertRows: async () => [R1, R2],
    lastRowPosition: async () => null,
    touchPage: async () => {},
    setRowDeleted: async () => {},
    rowsByIds: async () => [],
    existingPageIds: async () => new Set(),
    pagesLinkedElsewhere: async () => new Map(),
  };
  const svc: any = new TablesService(repo, {} as any, null as any, null as any, null as any, null as any, { filterAccessiblePageIds: async (o: any) => o.pageIds } as any, changes);
  svc.loadPage = async () => PAGE;
  return svc;
}

const feed = () => ({ record: jest.fn(), recordMany: jest.fn() });
const noted = (f: any) => [...f.record.mock.calls.map((c: any[]) => c[0]), ...f.recordMany.mock.calls.flatMap((c: any[]) => c[0])];

describe('rows', () => {
  it('rowsCreate: one row.created per row with the column names that were set', async () => {
    const f = feed();
    await make(f).rowsCreate(CTX, { pageId: 'pg', rows: [{ cells: { name0001: SECRET, amnt0001: 5 } }, { cells: { name0001: 'b' } }] });
    const n = noted(f);
    expect(n).toHaveLength(2);
    expect(n[0]).toMatchObject({ kind: 'row.created', workspaceId: 'ws', spaceId: 'sp', pageId: 'pg', rowId: R1, actorId: 'u1', title: 'Contacts', detail: { columns: ['Name', 'Amount'] } });
    expect(n[1]).toMatchObject({ rowId: R2, detail: { columns: ['Name'] } });
    expect(JSON.stringify(f.recordMany.mock.calls)).not.toContain(SECRET);
  });

  it('a bulk create is handed over in one recordMany call', async () => {
    const f = feed();
    const svc = make(f);
    svc.repo.insertRows = async (_t: any, _p: any, _w: any, _u: any, rows: any[]) => rows.map((_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await svc.rowsCreate(CTX, { pageId: 'pg', rows: Array.from({ length: 1000 }, () => ({ cells: { name0001: 'x' } })) });
    expect(f.recordMany).toHaveBeenCalledTimes(1);
    expect(f.recordMany.mock.calls[0][0]).toHaveLength(1000);
  });

  it('rowsUpdate: row.updated names the changed columns (including a cleared one), not the values', async () => {
    const f = feed();
    await make(f).rowsUpdate(CTX, { pageId: 'pg', updates: [{ rowId: R1, cells: { amnt0001: null, name0001: SECRET } }] });
    const [n] = noted(f);
    expect(n).toMatchObject({ kind: 'row.updated', rowId: R1, detail: { columns: ['Amount', 'Name'] } });
    expect(JSON.stringify(noted(f))).not.toContain(SECRET);
  });

  it('delete and restore note row ids only', async () => {
    const f = feed();
    const svc = make(f);
    await svc.rowsDelete(CTX, { pageId: 'pg', rowIds: [R1, R2] });
    await svc.rowsRestore(CTX, { pageId: 'pg', rowIds: [R1] });
    const n = noted(f);
    expect(n.map((x: any) => [x.kind, x.rowId, x.detail])).toEqual([
      ['row.deleted', R1, null], ['row.deleted', R2, null], ['row.restored', R1, null],
    ]);
  });
});

describe('actor_is_bot comes from the request, for every database hook', () => {
  const bots = (f: any) => noted(f).map((n: any) => n.actorIsBot);
  it('rows and columns by an API key are bot-made; by a signed-in person they are not', async () => {
    for (const isBotKey of [true, false]) {
      const f = feed();
      const svc = make(f);
      const ctx = { ...CTX, isBotKey };
      await svc.rowsCreate(ctx, { pageId: 'pg', rows: [{ cells: { name0001: 'x' } }] });
      await svc.rowsUpdate(ctx, { pageId: 'pg', updates: [{ rowId: R1, cells: { name0001: 'y' } }] });
      await svc.rowsDelete(ctx, { pageId: 'pg', rowIds: [R1] });
      await svc.rowsRestore(ctx, { pageId: 'pg', rowIds: [R1] });
      await svc.propertyCreate(ctx, { pageId: 'pg', name: 'P', type: 'text' });
      expect(bots(f)).toHaveLength(6); // the fake insert returns two ids
      expect(bots(f).every((b: any) => b === isBotKey)).toBe(true);
    }
  });
  it('an unknown caller (the chat) leaves it to the lookup', async () => {
    const f = feed();
    await make(f).rowsDelete(CTX, { pageId: 'pg', rowIds: [R1] });
    expect(bots(f)).toEqual([undefined]);
  });
});

describe('columns', () => {
  it('create, rename and delete are column.changed with names', async () => {
    const f = feed();
    const svc = make(f);
    await svc.propertyCreate(CTX, { pageId: 'pg', name: 'Phone', type: 'phone' });
    await svc.propertyUpdate(CTX, { pageId: 'pg', propertyId: 'amnt0001', name: 'Total' });
    await svc.propertyDelete(CTX, { pageId: 'pg', propertyId: 'amnt0001' });
    const n = noted(f);
    expect(n.map((x: any) => x.kind)).toEqual(['column.changed', 'column.changed', 'column.changed']);
    expect(n[0].detail).toEqual({ action: 'created', columns: ['Phone'] });
    expect(n[1].detail).toEqual({ action: 'updated', columns: ['Total'], renamedFrom: 'Amount' });
    expect(n[2].detail).toEqual({ action: 'deleted', columns: ['Total'] });
    expect(n.every((x: any) => x.rowId === undefined)).toBe(true);
  });

  it('an update that changes nothing notes nothing', async () => {
    const f = feed();
    await make(f).propertyUpdate(CTX, { pageId: 'pg', propertyId: 'amnt0001' });
    expect(noted(f)).toHaveLength(0);
  });
});

describe('database.created', () => {
  it('is noted after the database exists, with the creator and the column names', async () => {
    const f = feed();
    const svc = make(f);
    svc.spaceAbility = { createForUser: async () => ({ cannot: () => false }) };
    svc.pageService = { create: async () => ({ id: 'newdb', spaceId: 'sp', title: 'Trips' }) };
    svc.repo.insertView = async () => {};
    svc.pageRepo = { findById: async () => ({ id: 'newdb', spaceId: 'sp', title: 'Trips' }) };
    svc.buildInfo = async () => ({});
    await svc.create(CTX, { spaceId: 'sp', title: 'Trips', properties: [{ name: 'City', type: 'text' }, { name: 'Cost', type: 'number' }] });
    expect(noted(f)).toEqual([expect.objectContaining({ kind: 'database.created', pageId: 'newdb', title: 'Trips', actorId: 'u1', detail: { columns: ['City', 'Cost'] } })]);
  });
});

describe('a broken feed never fails a write', () => {
  it('writes succeed when the feed throws, and when there is no feed at all', async () => {
    const boom = { record: () => { throw new Error('boom'); }, recordMany: () => { throw new Error('boom'); } };
    await expect(make(boom).rowsCreate(CTX, { pageId: 'pg', rows: [{ cells: { name0001: 'x' } }] })).resolves.toBeDefined();
    await expect(make(boom).rowsDelete(CTX, { pageId: 'pg', rowIds: [R1] })).resolves.toEqual({ ok: true });
    await expect(make(boom).propertyCreate(CTX, { pageId: 'pg', name: 'P', type: 'text' })).resolves.toBeDefined();
    await expect(make(undefined).rowsDelete(CTX, { pageId: 'pg', rowIds: [R1] })).resolves.toEqual({ ok: true });
  });
});
