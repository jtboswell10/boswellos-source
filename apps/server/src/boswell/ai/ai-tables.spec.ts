// BoswellOS AI panel (AGPL-3.0). Unit tests for the database tools: reading,
// capping, summaries, who may see what, and the propose, approve, apply path
// run through the offline (fake) model.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AiTablesService,
  CELL_CHARS,
  MAX_PROPOSAL_ROWS,
  plainCell,
  plainDate,
} from './ai-tables.service';
import { AiToolsService, AI_TOOLS } from './ai-tools.service';
import { AiChatService, DATABASE_RULES } from './ai-chat.service';
import { ActionRefused, PendingAction } from './ai.types';
import { FakeLlmClient } from './ai-llm.client';

const opts = (names: string[]) => names.map((n, i) => ({ id: `opt${i}aaaaa`, name: n, color: 'gray' }));
const STATUS = opts(['New', 'Follow-up', 'Won']);
const TAGS = opts(['red', 'blue', 'green']);
const sid = (n: string) => STATUS.find((o) => o.name === n)!.id;
const tid = (n: string) => TAGS.find((o) => o.name === n)!.id;

const DB = '11111111-1111-4111-8111-111111111111';
const PROPS: any[] = [
  { id: 'name0001', pageId: DB, name: 'Name', type: 'text', position: 'a', isPrimary: true, typeOptions: {} },
  { id: 'status01', pageId: DB, name: 'Status', type: 'select', position: 'b', isPrimary: false, typeOptions: { options: STATUS } },
  { id: 'tags0001', pageId: DB, name: 'Tags', type: 'multiSelect', position: 'c', isPrimary: false, typeOptions: { options: TAGS } },
  { id: 'amount01', pageId: DB, name: 'Amount', type: 'number', position: 'd', isPrimary: false, typeOptions: { format: 'currency' } },
  { id: 'due00001', pageId: DB, name: 'Due', type: 'date', position: 'e', isPrimary: false, typeOptions: {} },
  { id: 'paid0001', pageId: DB, name: 'Paid', type: 'checkbox', position: 'f', isPrimary: false, typeOptions: {} },
  { id: 'notes001', pageId: DB, name: 'Notes', type: 'text', position: 'g', isPrimary: false, typeOptions: {} },
];

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function row(n: number, cells: Record<string, unknown>): any {
  return { id: uuid(n), pageId: DB, cells, position: String(n), rowPage: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
}

/** A stand-in for TablesService that keeps rows in memory and checks access the way the real one does. */
class FakeTables {
  rows: any[] = [];
  trashed = new Set<string>();
  canRead = true;
  canEdit = true;
  inTrash = false;
  queries: any[] = [];
  calls: string[] = [];
  spaceMember = true;

  private guard(write = false) {
    if (!this.canRead) throw new NotFoundException('Database not found');
    if (write && !this.canEdit) throw new ForbiddenException();
  }
  private alive() {
    return this.rows.filter((r) => !this.trashed.has(r.id));
  }
  async info(_ctx: any, dto: { pageId: string }) {
    this.guard();
    if (dto.pageId !== DB && dto.pageId !== 'slug000001') throw new NotFoundException('Database not found');
    return {
      page: { id: DB, slugId: 'slug000001', title: 'Invoices', icon: null, spaceId: 'space-1', parentPageId: null, deletedAt: this.inTrash ? '2026-12-01T00:00:00.000Z' : null },
      properties: PROPS,
      views: [{ id: 'v1', pageId: DB, name: 'All', type: 'table', position: 'a', config: {} }, { id: 'v2', pageId: DB, name: 'Unpaid', type: 'table', position: 'b', config: {} }],
      rowCount: this.alive().length,
      canEdit: this.canEdit,
    };
  }
  async list(_ctx: any, dto: any) {
    if (!this.spaceMember && dto.spaceId) throw new ForbiddenException();
    if (!this.spaceMember) return { items: [] };
    return { items: [{ id: DB, slugId: 'slug000001', title: 'Invoices', icon: null, spaceId: 'space-1', parentPageId: null, rowCount: this.alive().length, updatedAt: '2026-12-05T10:00:00.000Z' }] };
  }
  async rowsQuery(_ctx: any, dto: any) {
    this.guard();
    this.queries.push(dto);
    const all = this.alive();
    const items = all.slice(dto.offset ?? 0, (dto.offset ?? 0) + (dto.limit ?? 200));
    return { items, total: all.length, offset: dto.offset ?? 0, limit: dto.limit ?? 200 };
  }
  async rowsGet(_ctx: any, dto: any) {
    this.guard();
    return { items: dto.rowIds.map((i: string) => this.alive().find((r) => r.id === i)).filter(Boolean) };
  }
  async rowOfPage() {
    return null;
  }
  async rowsCreate(_ctx: any, dto: any) {
    this.guard(true);
    this.calls.push('create');
    const items = dto.rows.map((r: any) => row(1000 + this.rows.length + Math.floor(Math.random() * 1e6), { ...r.cells }));
    this.rows.push(...items);
    return { items };
  }
  async rowsUpdate(_ctx: any, dto: any) {
    this.guard(true);
    this.calls.push('update');
    for (const u of dto.updates) {
      const r = this.rows.find((x) => x.id === u.rowId);
      for (const [k, v] of Object.entries(u.cells)) {
        if (v === null) delete r.cells[k];
        else r.cells[k] = v;
      }
    }
    return { items: [] };
  }
  async rowsDelete(_ctx: any, dto: any) {
    this.guard(true);
    this.calls.push('delete');
    dto.rowIds.forEach((i: string) => this.trashed.add(i));
    return { ok: true };
  }
  async rowsRestore(_ctx: any, dto: any) {
    this.guard(true);
    this.calls.push('restore');
    dto.rowIds.forEach((i: string) => this.trashed.delete(i));
    return { items: [] };
  }
}

const user: any = { id: 'u1', workspaceId: 'ws1', name: 'Alex' };
const spaceRepo: any = { findById: jest.fn(async () => ({ id: 'space-1', name: 'General', slug: 'general' })) };

function make() {
  const tables = new FakeTables();
  const svc = new AiTablesService(tables as any, spaceRepo);
  return { tables, svc };
}
const json = (r: { content: string }) => JSON.parse(r.content);

function seedRows(tables: FakeTables) {
  tables.rows = [
    row(1, { name0001: 'Acme', status01: sid('New'), amount01: 100, due00001: { start: '2026-10-05' }, paid0001: true, tags0001: [tid('red'), tid('blue')] }),
    row(2, { name0001: 'Baker', status01: sid('Won'), amount01: 250.5, due00001: { start: '2026-10-20' }, tags0001: [tid('red')] }),
    row(3, { name0001: 'Smith', status01: sid('Follow-up'), amount01: 49.5, due00001: { start: '2026-11-02T10:00' } }),
    row(4, { name0001: 'Jones', status01: sid('New'), due00001: { start: '2026-11-15' }, paid0001: false }),
    row(5, { name0001: 'Young', paid0001: true }),
  ];
}

describe('plain wording', () => {
  it('writes dates and cells the way people say them', () => {
    expect(plainDate('2026-12-06')).toBe('December 6, 2026');
    expect(plainDate('2026-12-06T15:30')).toBe('December 6, 2026 3:30 PM');
    expect(plainDate('2026-12-06T00:05')).toBe('December 6, 2026 12:05 AM');
    expect(plainCell(PROPS[3], 1250.5)).toBe('$1,250.50');
    expect(plainCell(PROPS[5], true)).toBe('Yes');
    expect(plainCell(PROPS[1], sid('Won'))).toBe('Won');
    expect(plainCell(PROPS[4], { start: '2026-12-01', end: '2026-12-05' })).toBe('December 1, 2026 to December 5, 2026');
    expect(plainCell(PROPS[3], undefined)).toBe('(empty)');
  });
});

describe('list_databases and describe_database', () => {
  it('lists with a link and a plain date', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const r = await svc.run('list_databases', {}, user);
    const out = json(r);
    expect(out.databases[0]).toEqual({ databaseId: DB, title: 'Invoices', space: 'General', rows: 5, lastChanged: '2026-12-05', url: '/s/general/p/slug000001' });
  });

  it('a person outside the space gets nothing from list, by space or overall', async () => {
    const { svc, tables } = make();
    tables.spaceMember = false;
    const bySpace = await svc.run('list_databases', { spaceId: 'space-1' }, user);
    expect(bySpace.isError).toBe(true);
    expect(bySpace.content).not.toContain('Invoices');
    const all = await svc.run('list_databases', {}, user);
    expect(json(all).databases).toEqual([]);
  });

  it('describes columns, choices, views and row count', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const out = json(await svc.run('describe_database', { databaseId: DB }, user));
    expect(out.columns.map((c: any) => c.name)).toEqual(['Name', 'Status', 'Tags', 'Amount', 'Due', 'Paid', 'Notes']);
    expect(out.columns[1].options).toEqual(['New', 'Follow-up', 'Won']);
    expect(out.columns[0].is_title).toBe(true);
    expect(out.views.map((v: any) => v.name)).toEqual(['All', 'Unpaid']);
    expect(out.rowCount).toBe(5);
  });
});

describe('query_database', () => {
  it('returns values by column name, leaves empty cells out and says the total', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const r = await svc.run('query_database', { databaseId: DB, where: { Status: 'New' }, sort: { column: 'Due', direction: 'desc' }, search: 'a' }, user);
    const out = json(r);
    expect(out.total).toBe(5);
    expect(out.rows[0]).toEqual({
      rowId: uuid(1),
      values: { Name: 'Acme', Status: 'New', Tags: ['red', 'blue'], Amount: 100, Due: '2026-10-05', Paid: true },
    });
    expect(out.rows[4].values).toEqual({ Name: 'Young', Paid: true });
    expect(out.showing).toMatch(/All 5 matching rows/);
    // The names became ids on the way to the service.
    expect(tables.queries[0].filter).toEqual({ op: 'and', conditions: [{ propertyId: 'status01', operator: 'is', value: sid('New') }] });
    expect(tables.queries[0].sorts).toEqual([{ propertyId: 'due00001', direction: 'desc' }]);
    expect(tables.queries[0].search).toBe('a');
  });

  it('caps rows: 25 by default, 100 at most, and always says how many in all', async () => {
    const { svc, tables } = make();
    tables.rows = Array.from({ length: 1442 }, (_, i) => row(i + 1, { name0001: `Row ${i + 1}` }));
    const a = json(await svc.run('query_database', { databaseId: DB }, user));
    expect(a.returned).toBe(25);
    expect(a.total).toBe(1442);
    expect(a.nextOffset).toBe(25);
    expect(a.showing).toContain('Showing 25 of 1,442 rows');
    const b = json(await svc.run('query_database', { databaseId: DB, limit: 5000 }, user));
    expect(b.returned).toBe(100);
    const c = json(await svc.run('query_database', { databaseId: DB, limit: 100, offset: 1400 }, user));
    expect(c.returned).toBe(42);
    expect(c.nextOffset).toBeNull();
  });

  it('cuts long text with a marker and can return only some columns', async () => {
    const { svc, tables } = make();
    tables.rows = [row(1, { name0001: 'Acme', notes001: 'x'.repeat(CELL_CHARS + 500), amount01: 5 })];
    const full = json(await svc.run('query_database', { databaseId: DB }, user));
    const note: string = full.rows[0].values.Notes;
    expect(note.length).toBeLessThan(CELL_CHARS + 60);
    expect(note).toContain('[cut, 800 characters in all]');
    const some = json(await svc.run('query_database', { databaseId: DB, columns: ['Amount'] }, user));
    expect(some.rows[0].values).toEqual({ Name: 'Acme', Amount: 5 });
  });

  it('teaches the model the right names when it gets one wrong', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const bad = await svc.run('query_database', { databaseId: DB, where: { Stage: 'x' } }, user);
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain('Columns in this database: "Name", "Status"');
    const badOpt = await svc.run('query_database', { databaseId: DB, where: { Status: 'Lost' } }, user);
    expect(badOpt.content).toContain('Valid options: "New", "Follow-up", "Won"');
    const badView = await svc.run('query_database', { databaseId: DB, view: 'Late' }, user);
    expect(badView.content).toContain('Views: "All", "Unpaid"');
  });

  it('passes a saved view by id and works with the slug id', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    await svc.run('query_database', { databaseId: 'slug000001', view: 'unpaid' }, user);
    expect(tables.queries[0].viewId).toBe('v2');
  });

  it('a person with no access gets nothing, and learns nothing about whether it exists', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    tables.canRead = false;
    for (const tool of ['query_database', 'describe_database', 'summarize_database']) {
      const r = await svc.run(tool, { databaseId: DB }, user);
      expect(r.isError).toBe(true);
      expect(r.content).toBe('No database with that id exists, or you do not have access to it.');
      expect(r.content).not.toContain('Acme');
    }
    const missing = await svc.run('query_database', { databaseId: 'nope' }, user);
    expect(missing.content).toBe('No database with that id exists, or you do not have access to it.');
  });

  it('answers a normal page that is not a database the same way', async () => {
    const { svc } = make();
    (svc as any).tables.info = async () => {
      throw new BadRequestException('This page is not a database');
    };
    const r = await svc.run('query_database', { databaseId: 'page' }, user);
    expect(r.content).toBe('No database with that id exists, or you do not have access to it.');
  });

  it('reads as the person and never writes while reading', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const spy = jest.spyOn(tables, 'info');
    await svc.run('describe_database', { databaseId: DB }, user);
    expect(spy.mock.calls[0][0]).toMatchObject({ user, canWrite: false });
  });
});

describe('summarize_database', () => {
  const sum = async (input: any, rows?: (t: FakeTables) => void) => {
    const { svc, tables } = make();
    seedRows(tables);
    rows?.(tables);
    return json(await svc.run('summarize_database', { databaseId: DB, ...input }, user));
  };

  it('counts by a select column, with empty values as their own group', async () => {
    const out = await sum({ groupBy: 'Status' });
    expect(out.basedOnRows).toBe(5);
    expect(out.groups).toEqual([
      { group: 'New', rows: 2 },
      { group: '(empty)', rows: 1 },
      { group: 'Follow-up', rows: 1 },
      { group: 'Won', rows: 1 },
    ]);
    expect(out.totals).toEqual({ rows: 5 });
  });

  it('counts a multiSelect row under each choice and says so', async () => {
    const out = await sum({ groupBy: 'Tags' });
    expect(out.groups).toEqual([
      { group: '(empty)', rows: 3 },
      { group: 'red', rows: 2 },
      { group: 'blue', rows: 1 },
    ]);
    expect(out.notes.join(' ')).toMatch(/counted once under each/);
  });

  it('groups a checkbox as Checked and Not checked, an empty box counting as not checked', async () => {
    const out = await sum({ groupBy: 'Paid' });
    expect(out.groups).toEqual([
      { group: 'Not checked', rows: 3 },
      { group: 'Checked', rows: 2 },
    ]);
  });

  it('groups dates by month in order, and by year or day when asked', async () => {
    const out = await sum({ groupBy: 'Due', measures: [{ op: 'sum', column: 'Amount' }] });
    expect(out.groupedBy).toBe('Due (by month)');
    expect(out.groups).toEqual([
      { group: '2026-10', rows: 2, 'sum of Amount': 350.5 },
      { group: '2026-11', rows: 2, 'sum of Amount': 49.5 },
      { group: '(empty)', rows: 1, 'sum of Amount': null },
    ]);
    const year = await sum({ groupBy: 'Due', by: 'year' });
    expect(year.groups[0]).toEqual({ group: '2026', rows: 4 });
    const day = await sum({ groupBy: 'Due', by: 'day' });
    expect(day.groups.map((g: any) => g.group)).toEqual(['2026-10-05', '2026-10-20', '2026-11-02', '2026-11-15', '(empty)']);
  });

  it('works out sum, avg, min and max over all matching rows, ignoring empty cells', async () => {
    const out = await sum({
      measures: [
        { op: 'sum', column: 'Amount' },
        { op: 'avg', column: 'Amount' },
        { op: 'min', column: 'Amount' },
        { op: 'max', column: 'Due' },
      ],
    });
    expect(out.totals).toEqual({
      rows: 5,
      'sum of Amount': 400,
      'avg of Amount': 133.333333,
      'min of Amount': 49.5,
      'max of Due': '2026-11-15',
    });
    expect(out.emptyValues).toEqual({ Amount: 2, Due: 1 });
    expect(out.groups).toBeUndefined();
  });

  it('adds fractions without float noise', async () => {
    const out = await sum({ measures: [{ op: 'sum', column: 'Amount' }] }, (t) => {
      t.rows = [row(1, { amount01: 0.1 }), row(2, { amount01: 0.2 })];
    });
    expect(out.totals['sum of Amount']).toBe(0.3);
  });

  it('refuses to add up text or average dates, and says what works', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const bad = await svc.run('summarize_database', { databaseId: DB, measures: [{ op: 'sum', column: 'Name' }] }, user);
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/sum and avg need a number column/);
    const avg = await svc.run('summarize_database', { databaseId: DB, measures: [{ op: 'avg', column: 'Due' }] }, user);
    expect(avg.isError).toBe(true);
  });

  it('covers ALL matching rows, not one page, and passes the filter to every page', async () => {
    const { svc, tables } = make();
    tables.rows = Array.from({ length: 2345 }, (_, i) =>
      row(i + 1, { name0001: `R${i}`, status01: i % 3 === 0 ? sid('Won') : sid('New'), amount01: 2 }),
    );
    const out = json(await svc.run('summarize_database', { databaseId: DB, groupBy: 'Status', where: { Amount: { gte: 1 } }, measures: [{ op: 'sum', column: 'Amount' }] }, user));
    expect(out.basedOnRows).toBe(2345);
    expect(out.groups).toEqual([
      { group: 'New', rows: 1563, 'sum of Amount': 3126 },
      { group: 'Won', rows: 782, 'sum of Amount': 1564 },
    ]);
    expect(out.totals).toEqual({ rows: 2345, 'sum of Amount': 4690 });
    expect(tables.queries.map((q) => [q.offset, q.limit])).toEqual([[0, 1000], [1000, 1000], [2000, 1000]]);
    expect(tables.queries.every((q) => q.filter?.conditions?.[0]?.operator === 'gte')).toBe(true);
  });

  it('lists the biggest 50 groups and counts the rest', async () => {
    const { svc, tables } = make();
    tables.rows = Array.from({ length: 80 }, (_, i) => row(i + 1, { name0001: `Name ${i}` }));
    const out = json(await svc.run('summarize_database', { databaseId: DB, groupBy: 'Name' }, user));
    expect(out.groups).toHaveLength(50);
    expect(out.notes.join(' ')).toContain('30 more small groups');
  });

  it('refuses a summary that is too big to cover, rather than guessing', async () => {
    const { svc, tables } = make();
    tables.rowsQuery = (async () => ({ items: [], total: 60_000 })) as any;
    const r = await svc.run('summarize_database', { databaseId: DB }, user);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/60,000 rows match.*Add a where filter/);
  });
});

describe('proposals', () => {
  async function propose(tool: string, input: any, setup?: (t: FakeTables) => void) {
    const { svc, tables } = make();
    seedRows(tables);
    setup?.(tables);
    const r = await svc.run(tool, { databaseId: DB, ...input }, user);
    return { r, svc, tables, action: r.action };
  }

  it('add: translates names, writes nothing, and the card says what will be added', async () => {
    const { r, tables, action } = await propose('propose_add_rows', {
      rows: [{ Name: 'Acme Co', Status: 'new', Amount: '1,200', Due: '2026-12-31', Paid: 'no' }, { Name: 'Beta' }],
    });
    expect(r.isError).toBeFalsy();
    expect(tables.calls).toEqual([]);
    expect(r.content).toMatch(/Nothing has changed yet/);
    expect(action).toMatchObject({ type: 'add_rows', status: 'pending', summary: 'Add 2 rows to Invoices', databaseId: DB });
    const a = action as Extract<PendingAction, { type: 'add_rows' }>;
    expect(a.cells[0]).toEqual({ name0001: 'Acme Co', status01: sid('New'), amount01: 1200, due00001: { start: '2026-12-31' }, paid0001: false });
    expect(a.rows[0]).toEqual({
      title: 'Acme Co',
      values: [
        { column: 'Name', value: 'Acme Co' },
        { column: 'Status', value: 'New' },
        { column: 'Amount', value: '$1,200.00' },
        { column: 'Due', value: 'December 31, 2026' },
        { column: 'Paid', value: 'No' },
      ],
    });
  });

  it('add: a choice that does not exist is refused and nothing is proposed', async () => {
    const { r } = await propose('propose_add_rows', { rows: [{ Name: 'A', Status: 'Lost' }] });
    expect(r.isError).toBe(true);
    expect(r.action).toBeUndefined();
    expect(r.content).toContain('Valid options: "New", "Follow-up", "Won"');
  });

  it(`caps one proposal at ${MAX_PROPOSAL_ROWS} rows for add, update and delete`, async () => {
    const rows = Array.from({ length: MAX_PROPOSAL_ROWS + 1 }, (_, i) => ({ Name: `N${i}` }));
    const a = await propose('propose_add_rows', { rows });
    expect(a.r.isError).toBe(true);
    expect(a.r.content).toContain('at most 50 rows and this one has 51');
    expect(a.r.content).toContain('filtering the database in the grid');
    const ids = Array.from({ length: 51 }, (_, i) => uuid(i + 1));
    const u = await propose('propose_update_rows', { updates: ids.map((rowId) => ({ rowId, set: { Notes: 'x' } })) });
    expect(u.r.content).toContain('at most 50 rows');
    const d = await propose('propose_delete_rows', { rowIds: ids });
    expect(d.r.content).toContain('at most 50 rows');
    const ok = await propose('propose_add_rows', { rows: rows.slice(0, 50) });
    expect(ok.action).toBeDefined();
  });

  it('update: shows which row (title) and before and after, and leaves unchanged cells out', async () => {
    const { r, action } = await propose('propose_update_rows', {
      updates: [
        { rowId: uuid(3), set: { Status: 'Won', Amount: 49.5, Notes: 'Signed' } },
        { rowId: uuid(4), set: { Status: 'New' } }, // already New: nothing to change
      ],
    });
    expect(r.isError).toBeFalsy();
    const a = action as Extract<PendingAction, { type: 'update_rows' }>;
    expect(a.summary).toBe('Change 1 row in Invoices');
    expect(a.rows).toEqual([
      {
        rowId: uuid(3),
        title: 'Smith',
        changes: [
          { column: 'Status', before: 'Follow-up', after: 'Won' },
          { column: 'Notes', before: '(empty)', after: 'Signed' },
        ],
      },
    ]);
    expect(a.updates[0].cells).toEqual({ status01: sid('Won'), notes001: 'Signed' });
    expect(a.updates[0].before).toEqual({ status01: sid('Follow-up') });
    expect(r.content).toMatch(/1 row will change; 1 row already had these values/);
  });

  it('update: clearing a cell shows as before and (empty)', async () => {
    const { action } = await propose('propose_update_rows', { updates: [{ rowId: uuid(2), set: { Amount: null } }] });
    expect((action as any).rows[0].changes).toEqual([{ column: 'Amount', before: '$250.50', after: '(empty)' }]);
    expect((action as any).updates[0].cells).toEqual({ amount01: null });
  });

  it('update and delete refuse rows that are not there, with a way forward', async () => {
    const u = await propose('propose_update_rows', { updates: [{ rowId: uuid(99), set: { Notes: 'x' } }] });
    expect(u.r.isError).toBe(true);
    expect(u.r.content).toContain('was not found in this database');
    expect(u.r.content).toContain('query_database');
    const d = await propose('propose_delete_rows', { rowIds: ['not-an-id'] });
    expect(d.r.content).toMatch(/is not a row id/);
    const dup = await propose('propose_delete_rows', { rowIds: [uuid(1), uuid(1)] });
    expect(dup.r.content).toMatch(/appears twice/);
    const nothing = await propose('propose_update_rows', { updates: [{ rowId: uuid(1), set: { Status: 'New' } }] });
    expect(nothing.r.content).toMatch(/nothing to change/);
  });

  it('delete: names the rows and says they can be restored', async () => {
    const { r, action } = await propose('propose_delete_rows', { rowIds: [uuid(1), uuid(5)] });
    const a = action as Extract<PendingAction, { type: 'delete_rows' }>;
    expect(a.summary).toBe('Move 2 rows in Invoices to the trash');
    expect(a.rows.map((x) => x.title)).toEqual(['Acme', 'Young']);
    expect(r.content).toMatch(/can be restored/);
  });

  it('a reader can query, but the proposal is refused up front', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    tables.canEdit = false;
    expect(json(await svc.run('query_database', { databaseId: DB }, user)).total).toBe(5);
    for (const [tool, input] of [
      ['propose_add_rows', { rows: [{ Name: 'x' }] }],
      ['propose_update_rows', { updates: [{ rowId: uuid(1), set: { Notes: 'x' } }] }],
      ['propose_delete_rows', { rowIds: [uuid(1)] }],
    ] as const) {
      const r = await svc.run(tool, { databaseId: DB, ...input }, user);
      expect(r.isError).toBe(true);
      expect(r.action).toBeUndefined();
      expect(r.content).toContain('not allowed to edit');
    }
  });

  it('a database in the trash is read-only', async () => {
    const { r } = await propose('propose_add_rows', { rows: [{ Name: 'x' }] }, (t) => (t.inTrash = true));
    expect(r.content).toContain('in the trash');
  });
});

describe('approval', () => {
  const approve = async (svc: AiTablesService, action: PendingAction) => svc.execute(action, user);

  it('a reader whose proposal slipped through is refused when approving, and nothing is written', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const add = (await svc.run('propose_add_rows', { databaseId: DB, rows: [{ Name: 'x' }] }, user)).action!;
    const del = (await svc.run('propose_delete_rows', { databaseId: DB, rowIds: [uuid(1)] }, user)).action!;
    const upd = (await svc.run('propose_update_rows', { databaseId: DB, updates: [{ rowId: uuid(1), set: { Notes: 'z' } }] }, user)).action!;
    tables.canEdit = false; // their right was taken away before they clicked
    for (const a of [add, del, upd]) {
      await expect(approve(svc, a)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(tables.calls).toEqual([]);
    expect(tables.rows).toHaveLength(5);
  });

  it('adds, updates and deletes the rows, and undo reverses add and delete', async () => {
    const { svc, tables } = make();
    seedRows(tables);

    const add = (await svc.run('propose_add_rows', { databaseId: DB, rows: [{ Name: 'Acme Two', Status: 'New' }] }, user)).action!;
    expect(tables.rows).toHaveLength(5); // proposing wrote nothing
    const added = await approve(svc, add);
    expect(added).toMatchObject({ pageId: DB, title: 'Invoices', spaceSlug: 'general', slugId: 'slug000001', count: 1 });
    expect(tables.rows).toHaveLength(6);
    expect(tables.rows[5].cells).toEqual({ name0001: 'Acme Two', status01: sid('New') });
    add.status = 'done';
    (add as any).result = added;
    await svc.undo(add, user);
    expect(tables.trashed.has(added.rowIds![0])).toBe(true);

    const upd = (await svc.run('propose_update_rows', { databaseId: DB, updates: [{ rowId: uuid(3), set: { Status: 'Won', Paid: true } }] }, user)).action!;
    await approve(svc, upd);
    expect(tables.rows[2].cells.status01).toBe(sid('Won'));
    expect(tables.rows[2].cells.paid0001).toBe(true);

    const del = (await svc.run('propose_delete_rows', { databaseId: DB, rowIds: [uuid(1), uuid(2)] }, user)).action!;
    const deleted = await approve(svc, del);
    expect(deleted.count).toBe(2);
    expect(tables.trashed.has(uuid(1))).toBe(true);
    del.status = 'done';
    (del as any).result = deleted;
    await svc.undo(del, user);
    expect(tables.trashed.has(uuid(1))).toBe(false);
  });

  it('refuses an update when the rows changed after it was proposed', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const upd = (await svc.run('propose_update_rows', { databaseId: DB, updates: [{ rowId: uuid(3), set: { Status: 'Won' } }] }, user)).action!;
    tables.rows[2].cells.status01 = sid('New'); // someone else got there first
    await expect(approve(svc, upd)).rejects.toBeInstanceOf(ActionRefused);
    expect(tables.calls).not.toContain('update');
    const gone = (await svc.run('propose_update_rows', { databaseId: DB, updates: [{ rowId: uuid(4), set: { Notes: 'a' } }] }, user)).action!;
    tables.trashed.add(uuid(4));
    await expect(approve(svc, gone)).rejects.toBeInstanceOf(ActionRefused);
  });

  it('turns a server complaint into words the person can read', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const add = (await svc.run('propose_add_rows', { databaseId: DB, rows: [{ Name: 'x' }] }, user)).action!;
    tables.rowsCreate = async () => {
      throw new BadRequestException('This database is in the trash, so it is read-only');
    };
    await expect(approve(svc, add)).rejects.toThrow(new ActionRefused('This database is in the trash, so it is read-only'));
  });
});

describe('the chat tools and prompt', () => {
  it('declares the database tools next to the page tools, with no column, view or database writes', () => {
    const names = AI_TOOLS.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['search_pages', 'list_databases', 'describe_database', 'query_database', 'summarize_database', 'propose_add_rows', 'propose_update_rows', 'propose_delete_rows']),
    );
    expect(names.filter((n) => /column|view|propose_create_database|drop/i.test(n))).toEqual([]);
  });

  it('routes a database tool through AiToolsService', async () => {
    const { tables, svc } = make();
    seedRows(tables);
    const tools = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, svc);
    const r = await tools.run('summarize_database', { databaseId: DB, groupBy: 'Status' }, user);
    expect(json(r).basedOnRows).toBe(5);
  });

  it('tells the model when to use databases, never to invent, and to state the row count', () => {
    expect(DATABASE_RULES).toMatch(/use the database tools/);
    expect(DATABASE_RULES).toMatch(/Never invent rows/);
    expect(DATABASE_RULES).toMatch(/Always say how many rows/);
    expect(DATABASE_RULES).toMatch(/December 6, 2026/);
    expect(DATABASE_RULES).toMatch(/at most 50 rows/);
  });
});

describe('page context', () => {
  it('describes the database when the chat is opened on a database page', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    const block = await svc.contextBlock({ id: DB, isBase: true }, user);
    expect(block).toContain('<current_database database_id="' + DB + '" title="Invoices" space="General" rows="5" can_edit="true">');
    expect(block).toContain('Status (select: New, Follow-up, Won)');
    expect(block).toContain('Name (text, title)');
    expect(block).toContain('Views: All, Unpaid');
    expect(block).not.toContain('Acme'); // rows are read with tools, not pasted in
  });

  it('gives the row values when the chat is opened on a row page', async () => {
    const { svc, tables } = make();
    seedRows(tables);
    tables.rowOfPage = (async () => ({ databaseId: DB, row: tables.rows[2] })) as any;
    const block = (await svc.contextBlock({ id: 'row-page', isBase: false }, user))!;
    expect(block).toContain('<current_database_row');
    expect(block).toContain(`row_id="${uuid(3)}"`);
    expect(block).toContain('"Name":"Smith"');
    expect(block).toContain('"Status":"Follow-up"');
  });

  it('stays quiet for a normal page, and for a database the person cannot read', async () => {
    const { svc, tables } = make();
    expect(await svc.contextBlock({ id: 'plain', isBase: false }, user)).toBeNull();
    tables.canRead = false;
    expect(await svc.contextBlock({ id: DB, isBase: true }, user)).toBeNull();
  });

  it('stays within its size budget', async () => {
    const { svc } = make();
    const many = Array.from({ length: 100 }, (_, i) => ({
      id: `col${String(i).padStart(5, '0')}`, pageId: DB, name: `Column number ${i} with a long name`, type: 'select', position: 'a', isPrimary: false,
      typeOptions: { options: opts(Array.from({ length: 60 }, (_, j) => `Choice ${j}`)) },
    }));
    (svc as any).tables.info = async () => ({ page: { id: DB, slugId: 's', title: 'Big', spaceId: 'space-1', deletedAt: null }, properties: many, views: [], rowCount: 1, canEdit: true });
    const block = (await svc.contextBlock({ id: DB, isBase: true }, user))!;
    expect(block.length).toBeLessThanOrEqual(6000 + 20);
  });
});

// ---- the whole path through the chat service with the offline model ----------

function fakeKysely() {
  const store = { chats: [] as any[], messages: [] as any[] };
  const run = (q: any, verb: string) => {
    const t = q.table;
    if (q.op === 'insert' && t === 'boswellAiChats') {
      const c = { id: 'c0000000-0000-4000-8000-000000000001', title: null, ...q.vals };
      store.chats.push(c);
      return verb === 'execute' ? [c] : c;
    }
    if (q.op === 'insert' && t === 'boswellAiMessages') {
      const m = { id: `m0000000-0000-4000-8000-00000000000${store.messages.length + 1}`, ...q.vals, actions: q.vals.actions ?? null };
      store.messages.push(m);
      return verb === 'execute' ? [m] : { id: m.id };
    }
    if (q.op === 'update' && t === 'boswellAiMessages') {
      const m = store.messages.find((x) => x.id === q.where.id);
      if (m) Object.assign(m, q.set);
      return [];
    }
    if (q.op === 'update') return [];
    if (q.op === 'select' && t === 'boswellAiChats') return store.chats.find((c) => c.id === q.where.id) ?? undefined;
    if (q.op === 'select' && t === 'boswellAiMessages') {
      if (q.where.chatId) return store.messages.filter((m) => m.chatId === q.where.chatId);
      return store.messages.find((m) => m.id === q.where.id);
    }
    return undefined;
  };
  const builder = (op: string, table: string) => {
    const q: any = { op, table, where: {} };
    const p: any = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') return undefined;
          if (prop === 'values') return (v: any) => ((q.vals = v), p);
          if (prop === 'set') return (v: any) => ((q.set = v), p);
          if (prop === 'where') return (c: string, _o: string, v: unknown) => ((q.where[c] = v), p);
          if (prop === 'execute' || prop === 'executeTakeFirst' || prop === 'executeTakeFirstOrThrow') {
            return async () => run(q, prop === 'execute' ? 'execute' : 'one');
          }
          return () => p;
        },
      },
    );
    return p;
  };
  const db: any = { selectFrom: (t: string) => builder('select', t), insertInto: (t: string) => builder('insert', t), updateTable: (t: string) => builder('update', t), deleteFrom: (t: string) => builder('delete', t) };
  // resolveAction now runs in a transaction that locks the message row; the fake has no locks to take.
  db.transaction = () => ({ execute: async (fn: (trx: any) => Promise<unknown>) => fn(db) });
  return { db, store };
}

describe('propose, approve, apply through the chat (offline model)', () => {
  function makeChat() {
    const { tables, svc } = make();
    seedRows(tables);
    const { db, store } = fakeKysely();
    const budget: any = { assertCanSpend: jest.fn(), record: jest.fn(async () => 0), myUsage: jest.fn(async () => ({ spentUsd: 0, capUsd: 10, resetsAt: '' })) };
    const toolsSvc = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, svc);
    (toolsSvc as any).viewablePage = async () => null;
    const chat = new AiChatService(db as any, budget, toolsSvc, {} as any, {} as any, {} as any, {} as any, {} as any, svc);
    chat.setLlmClient(new FakeLlmClient());
    return { chat, tables, store, svc };
  }
  const ask = async (chat: AiChatService, message: string) => {
    const events: { event: string; data: any }[] = [];
    await chat.runTurn(user, { message }, (event, data) => events.push({ event, data }), new AbortController().signal);
    return events;
  };

  it('the proposal shows up as a card, nothing is written until confirm, and confirm writes it once', async () => {
    const { chat, tables, store } = makeChat();
    const events = await ask(chat, `add a row\ndb:propose_add_rows {"databaseId":"${DB}","rows":[{"Name":"Acme Two","Status":"New"}]}`);
    const action = events.find((e) => e.event === 'action')!.data;
    expect(action).toMatchObject({ type: 'add_rows', status: 'pending', summary: 'Add 1 row to Invoices' });
    expect(tables.rows).toHaveLength(5);
    const done = events.find((e) => e.event === 'done')!.data;
    expect(done.messageId).toBeTruthy();

    const r1 = await chat.resolveAction(user, done.messageId, action.id, 'confirm');
    expect(r1.status).toBe('done');
    expect(tables.rows).toHaveLength(6);
    // A second click does not write twice.
    const r2 = await chat.resolveAction(user, done.messageId, action.id, 'confirm');
    expect(r2.status).toBe('done');
    expect(tables.rows).toHaveLength(6);
    expect(store.messages[1].actions).toContain('"status":"done"');

    const undone = await chat.resolveAction(user, done.messageId, action.id, 'undo');
    expect(undone.status).toBe('undone');
    expect(tables.trashed.size).toBe(1);
  });

  it('dismiss writes nothing', async () => {
    const { chat, tables } = makeChat();
    const events = await ask(chat, `db:propose_delete_rows {"databaseId":"${DB}","rowIds":["${uuid(1)}"]}`);
    const action = events.find((e) => e.event === 'action')!.data;
    const done = events.find((e) => e.event === 'done')!.data;
    const r = await chat.resolveAction(user, done.messageId, action.id, 'dismiss');
    expect(r.status).toBe('dismissed');
    expect(tables.calls).toEqual([]);
  });

  it('a reader gets a failed card with plain words, not a write', async () => {
    const { chat, tables } = makeChat();
    const events = await ask(chat, `db:propose_update_rows {"databaseId":"${DB}","updates":[{"rowId":"${uuid(3)}","set":{"Status":"Won"}}]}`);
    const action = events.find((e) => e.event === 'action')!.data;
    const done = events.find((e) => e.event === 'done')!.data;
    tables.canEdit = false;
    const r = await chat.resolveAction(user, done.messageId, action.id, 'confirm');
    expect(r.status).toBe('failed');
    expect((r as any).error).toBe('You do not have permission to do that.');
    expect(tables.calls).toEqual([]);
  });

  it('a read tool call streams its summary and a link to the database', async () => {
    const { chat } = makeChat();
    const events = await ask(chat, `how many?\ndb:summarize_database {"databaseId":"${DB}","groupBy":"Status"}`);
    const tool = events.find((e) => e.event === 'tool' && e.data.status === 'done')!.data;
    expect(tool.summary).toBe('Counted "Invoices": 5 rows by Status');
    expect(tool.link).toEqual({ title: 'Invoices', url: '/s/general/p/slug000001' });
  });
});
