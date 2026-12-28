// Tools tested against a stub `fetch` that plays the databases server per the contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DocmostClient } from './docmost.js';
import { registerDatabaseTools } from './database-tools.js';
import { registerTools } from './tools.js';
import type { Property, Row, View } from './tables.js';
import { LINK_ID, PAGE_ID, props } from './fixture.js';

// ---------- the stub server ----------

class Stub {
  calls: { path: string; body: any; auth: string | null }[] = [];
  properties: Property[] = props();
  rows: (Row & { deleted?: boolean })[] = [];
  views: View[] = [{ id: 'view0001', name: 'Table', type: 'table', config: {} }, {
    id: 'view0002', name: 'Open only', type: 'table',
    config: { filter: { op: 'and', conditions: [{ propertyId: 'status01', operator: 'is', value: 'optopen1' }] }, sorts: [{ propertyId: 'amount01', direction: 'desc' }] },
  }];
  canEdit = true;
  deletedAt: string | null = null;
  nextId = 1;
  maxRowsPerCall = 1000;
  failOnCall: { path: string; nth: number; status: number; message: string } | null = null;
  seen: Record<string, number> = {};
  created: any = null;

  fetch: typeof fetch = async (url, init) => {
    const path = String(url).replace(/^.*\/api/, '');
    const body = JSON.parse(String(init?.body ?? '{}'));
    const auth = (init?.headers as Record<string, string>)?.authorization ?? null;
    this.calls.push({ path, body, auth });
    this.seen[path] = (this.seen[path] ?? 0) + 1;
    if (this.failOnCall && this.failOnCall.path === path && this.seen[path] === this.failOnCall.nth)
      return this.err(this.failOnCall.status, this.failOnCall.message);
    try {
      const data = this.route(path, body);
      return new Response(JSON.stringify({ data, success: true, status: 200 }), { status: 200 });
    } catch (e: any) {
      return this.err(e.status ?? 400, e.message);
    }
  };

  err(status: number, message: string) {
    return new Response(JSON.stringify({ message, statusCode: status }), { status });
  }
  bad(message: string, status = 400): never {
    throw Object.assign(new Error(message), { status });
  }

  info() {
    return {
      page: { id: PAGE_ID, slugId: 'dbslug1', title: 'Contacts', icon: null, spaceId: 's1', parentPageId: null, deletedAt: this.deletedAt },
      properties: this.properties,
      views: this.views,
      rowCount: this.rows.filter((r) => !r.deleted).length,
      canEdit: this.canEdit,
    };
  }

  checkCells(cells: Record<string, any>, idx: number) {
    for (const [pid, v] of Object.entries(cells)) {
      const p = this.properties.find((x) => x.id === pid);
      if (!p) this.bad(`rows[${idx}]: unknown property ${pid}`);
      if (v === null) continue;
      if (p.type === 'select' && !p.typeOptions.options.some((o: any) => o.id === v))
        this.bad(`rows[${idx}].${pid}: not an option id`);
      if (p.type === 'number' && typeof v !== 'number') this.bad(`rows[${idx}].${pid}: expected number`);
    }
  }

  matches(row: Row, c: any): boolean {
    if (c.conditions) {
      const f = (x: any) => this.matches(row, x);
      return c.op === 'and' ? c.conditions.every(f) : c.conditions.some(f);
    }
    const v = row.cells[c.propertyId];
    const txt = typeof v === 'string' ? v.toLowerCase() : '';
    const arg = typeof c.value === 'string' ? c.value.toLowerCase() : c.value;
    switch (c.operator) {
      case 'is': return v && typeof v === 'object' ? v.start === arg : txt === arg;
      case 'isNot': return txt !== arg;
      case 'contains': return Array.isArray(v) ? v.includes(c.value) : txt.includes(arg);
      case 'notContains': return Array.isArray(v) ? !v.includes(c.value) : !txt.includes(arg);
      case 'startsWith': return txt.startsWith(arg);
      case 'endsWith': return txt.endsWith(arg);
      case 'isEmpty': return v === undefined;
      case 'isNotEmpty': return v !== undefined;
      case 'eq': return v === c.value;
      case 'neq': return v !== c.value;
      case 'gt': return v > c.value;
      case 'gte': return v >= c.value;
      case 'lt': return v < c.value;
      case 'lte': return v <= c.value;
      case 'isChecked': return v === true;
      case 'isNotChecked': return v !== true;
      case 'before': return v?.start < c.value;
      case 'after': return v?.start > c.value;
      case 'onOrBefore': return v?.start <= c.value;
      case 'onOrAfter': return v?.start >= c.value;
      case 'anyOf': return Array.isArray(v) ? v.some((x) => c.value.includes(x)) : c.value.includes(v);
      case 'noneOf': return Array.isArray(v) ? !v.some((x) => c.value.includes(x)) : !c.value.includes(v);
    }
    this.bad(`bad operator ${c.operator}`);
  }

  route(path: string, b: any): any {
    if (path === '/tables/list')
      return { items: [{ id: PAGE_ID, slugId: 'dbslug1', title: 'Contacts', icon: null, spaceId: 's1', parentPageId: null, rowCount: this.rows.length, updatedAt: 'now' }] };
    if (path === '/tables/create') {
      this.created = b;
      return { ...this.info(), page: { ...this.info().page, title: b.title, spaceId: b.spaceId, parentPageId: b.parentPageId ?? null } };
    }
    if (b.pageId !== PAGE_ID && b.pageId !== 'dbslug1') this.bad('Page not found', 404);
    switch (path) {
      case '/tables/info': return this.info();
      case '/tables/properties/create': {
        const p: Property = { id: 'newcol' + this.nextId++, name: b.name, type: b.type, isPrimary: false, typeOptions: b.typeOptions };
        if (p.type === 'select' || p.type === 'multiSelect')
          p.typeOptions = { options: b.typeOptions.options.map((o: any, i: number) => ({ id: `o${i}xxxxxx`, ...o })) };
        this.properties.push(p);
        return p;
      }
      case '/tables/properties/update': {
        const p = this.properties.find((x) => x.id === b.propertyId)!;
        const opts = b.typeOptions.options.map((o: any, i: number) => ({ id: o.id ?? `n${this.nextId++}${i}abcdef`, ...o }));
        p.typeOptions = { ...b.typeOptions, options: opts };
        return { property: p, converted: 0, lost: 0 };
      }
      case '/tables/rows/query': {
        let view = this.views.find((v) => v.id === b.viewId);
        const filter = b.filter ?? view?.config?.filter;
        const sorts = b.sorts ?? view?.config?.sorts;
        let list = this.rows.filter((r) => !r.deleted && (!filter || this.matches(r, filter)));
        if (b.search) list = list.filter((r) => JSON.stringify(r.cells).toLowerCase().includes(String(b.search).toLowerCase()));
        if (sorts?.[0]) {
          const s = sorts[0];
          list = [...list].sort((x, y) => {
            const a = x.cells[s.propertyId], c = y.cells[s.propertyId];
            if (a === undefined) return 1;
            if (c === undefined) return -1;
            return (a < c ? -1 : a > c ? 1 : 0) * (s.direction === 'desc' ? -1 : 1);
          });
        }
        const limit = Math.min(b.limit ?? 200, 1000);
        const offset = b.offset ?? 0;
        return { items: list.slice(offset, offset + limit), total: list.length, offset, limit };
      }
      case '/tables/rows/create': {
        if (b.rows.length > this.maxRowsPerCall) this.bad('too many rows');
        if (JSON.stringify(b).length > 1024 * 1024) this.bad('body too large', 413);
        b.rows.forEach((r: any, i: number) => this.checkCells(r.cells ?? {}, i));
        const items = b.rows.map((r: any) => {
          const row: Row = { id: `row-${this.nextId++}`, pageId: PAGE_ID, cells: r.cells ?? {}, rowPage: null };
          this.rows.push(row);
          return row;
        });
        return { items };
      }
      case '/tables/rows/update': {
        b.updates.forEach((u: any, i: number) => this.checkCells(u.cells ?? {}, i));
        const items = b.updates.map((u: any) => {
          const row = this.rows.find((r) => r.id === u.rowId);
          if (!row) this.bad(`row ${u.rowId} not found`, 404);
          for (const [k, v] of Object.entries(u.cells ?? {})) {
            if (v === null) delete row.cells[k];
            else row.cells[k] = v;
          }
          return row;
        });
        return { items };
      }
      case '/tables/rows/delete':
        for (const id of b.rowIds) this.rows.find((r) => r.id === id)!.deleted = true;
        return { ok: true };
      case '/tables/rows/restore':
        return { items: b.rowIds.map((id: string) => { const r = this.rows.find((x) => x.id === id)!; r.deleted = false; return r; }) };
      case '/tables/rows/page': {
        const row = this.rows.find((r) => r.id === b.rowId);
        if (!row) this.bad('row not found', 404);
        row.rowPage ??= { id: 'rowpage-' + row.id, slugId: 'slug' + row.id, title: row.cells.title001 ?? '' };
        return row;
      }
    }
    this.bad('no such route ' + path, 404);
  }
}

// ---------- calling tools like an MCP client would ----------

type Registered = { name: string; config: any; handler: (a: any) => Promise<any> };

function setup() {
  const stub = new Stub();
  const tools = new Map<string, Registered>();
  const fakeServer: any = { registerTool: (name: string, config: any, handler: any) => tools.set(name, { name, config, handler }) };
  registerDatabaseTools(fakeServer, new DocmostClient('http://docmost.test', 'BOTKEY', stub.fetch));
  const call = async (name: string, args: any) => {
    const t = tools.get(name)!;
    const parsed = t.config.inputSchema.parse(args);
    const res = await t.handler(parsed);
    const text = res.content[0].text as string;
    return { isError: !!res.isError, text, json: res.isError ? null : JSON.parse(text) };
  };
  return { stub, tools, call };
}

const seed = (stub: Stub) => {
  stub.rows = [
    { id: 'r1', cells: { title001: 'Ada', amount01: 30, status01: 'optopen1', tags0001: ['tagalpha'], due00001: { start: '2026-12-01' } } },
    { id: 'r2', cells: { title001: 'Bob', amount01: 10, status01: 'optdone1', done0001: true } },
    { id: 'r3', cells: { title001: 'Cy', amount01: 20, status01: 'optopen1' } },
  ];
};

test('registers the database tools and no destructive structure tools', () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), [
    'database_add_column', 'database_add_rows', 'database_create', 'database_delete_rows', 'database_get',
    'database_list', 'database_query', 'database_restore_rows', 'database_row_page', 'database_update_rows',
  ]);
  for (const name of tools.keys()) assert.doesNotMatch(name, /drop|remove_column|delete_column|delete_database|delete_view/);
});

test('every tool schema converts to JSON schema and registerTools wires them in', () => {
  const { tools } = setup();
  for (const t of tools.values()) {
    const js: any = z.toJSONSchema(t.config.inputSchema);
    assert.equal(js.type, 'object', t.name);
  }
  const all = new Map<string, any>();
  registerTools({ registerTool: (n: string, c: any) => all.set(n, c) } as any, new DocmostClient('http://x', 'k', new Stub().fetch));
  assert.ok(all.has('get_page') && all.has('database_query'));
  assert.equal(all.size, 29); // 14 page tools + 10 database tools + 5 change feed tools
});

test('descriptions say when to use a database and that deletes are soft', () => {
  const { tools } = setup();
  assert.match(tools.get('database_list')!.config.description, /instead of a page/);
  assert.match(tools.get('database_create')!.config.description, /instead of a page/);
  assert.match(tools.get('database_delete_rows')!.config.description, /soft delete/);
  assert.match(tools.get('database_delete_rows')!.config.description, /restored|bring.*back|database_restore_rows/);
});

test('the caller bot key is forwarded on every call', async () => {
  const { stub, call } = setup();
  await call('database_get', { database_id: PAGE_ID });
  assert.ok(stub.calls.length > 0);
  assert.ok(stub.calls.every((c) => c.auth === 'Bearer BOTKEY'));
});

test('database_list passes filters and shapes the result', async () => {
  const { stub, call } = setup();
  const r = await call('database_list', { space_id: '33333333-3333-4333-8333-333333333333', query: 'cont' });
  assert.deepEqual(stub.calls[0].body, { spaceId: '33333333-3333-4333-8333-333333333333', query: 'cont' });
  assert.deepEqual(r.json[0], { id: PAGE_ID, slug_id: 'dbslug1', title: 'Contacts', icon: null, space_id: 's1', parent_page_id: null, row_count: 0, updated_at: 'now' });
});

test('database_get describes columns with names and options, views by name', async () => {
  const { call } = setup();
  const r = (await call('database_get', { database_id: 'dbslug1' })).json;
  assert.equal(r.id, PAGE_ID);
  assert.equal(r.title, 'Contacts');
  assert.equal(r.columns.length, 10);
  assert.deepEqual(r.columns[0], { name: 'Name', type: 'text', is_title: true });
  assert.deepEqual(r.columns.find((c: any) => c.name === 'Status').options, ['Open', 'Done', 'Stuck, waiting']);
  assert.equal(r.views[1].name, 'Open only');
  assert.deepEqual(r.views[1].filter, { op: 'and', conditions: [{ column: 'Status', operator: 'is', value: 'Open' }] });
  assert.deepEqual(r.views[1].sort, [{ column: 'Amount', direction: 'desc' }]);
  assert.equal(r.can_edit, true);
});

test('database_query: human rows, defaults, total and next_offset', async () => {
  const { stub, call } = setup();
  seed(stub);
  const r = (await call('database_query', { database_id: PAGE_ID })).json;
  assert.equal(stub.calls.at(-1)!.body.limit, 50);
  assert.equal(stub.calls.at(-1)!.body.offset, 0);
  assert.equal(r.total, 3);
  assert.equal(r.next_offset, null);
  assert.equal(r.rows[0].row_id, 'r1');
  assert.equal(r.rows[0].values.Status, 'Open');
  assert.deepEqual(r.rows[0].values.Tags, ['alpha']);
  assert.equal(r.rows[0].values.Due, '2026-12-01');
  assert.equal(r.rows[0].row_page, null);
  assert.equal(r.rows[1].values.Done, true);
  assert.equal(r.rows[2].values.Site, null);
});

test('database_query: where, sort, search, paging go over the wire as ids', async () => {
  const { stub, call } = setup();
  seed(stub);
  const r = (await call('database_query', {
    database_id: PAGE_ID,
    where: { Status: 'open', Amount: { gte: 15 } },
    sort: { column: 'Amount', direction: 'desc' },
    limit: 1,
  })).json;
  const sent = stub.calls.at(-1)!.body;
  assert.deepEqual(sent.filter, { op: 'and', conditions: [
    { propertyId: 'status01', operator: 'is', value: 'optopen1' },
    { propertyId: 'amount01', operator: 'gte', value: 15 },
  ] });
  assert.deepEqual(sent.sorts, [{ propertyId: 'amount01', direction: 'desc' }]);
  assert.equal(r.total, 2);
  assert.equal(r.returned, 1);
  assert.equal(r.next_offset, 1);
  assert.equal(r.rows[0].values.Name, 'Ada');
  const page2 = (await call('database_query', { database_id: PAGE_ID, where: { Status: 'open' }, sort: [{ column: 'Amount', direction: 'desc' }], limit: 1, offset: 1 })).json;
  assert.equal(page2.rows[0].values.Name, 'Cy');
  assert.equal(page2.next_offset, null);
  const s = (await call('database_query', { database_id: PAGE_ID, search: 'bob' })).json;
  assert.equal(s.total, 1);
  assert.equal((await call('database_query', { database_id: PAGE_ID, where: { Done: true } })).json.rows[0].values.Name, 'Bob');
  assert.equal((await call('database_query', { database_id: PAGE_ID, where: { Tags: { isEmpty: true } } })).json.total, 2);
  assert.equal((await call('database_query', { database_id: PAGE_ID, where: { $or: [{ Name: 'Ada' }, { Name: 'Bob' }] } })).json.total, 2);
  assert.equal((await call('database_query', { database_id: PAGE_ID, where: { Due: { onOrAfter: '2026-12-01' } } })).json.total, 1);
});

test('database_query: view by name sends the view id and the view applies', async () => {
  const { stub, call } = setup();
  seed(stub);
  const r = (await call('database_query', { database_id: PAGE_ID, view: 'open only' })).json;
  assert.equal(stub.calls.at(-1)!.body.viewId, 'view0002');
  assert.equal(stub.calls.at(-1)!.body.filter, undefined);
  assert.deepEqual(r.rows.map((x: any) => x.values.Name), ['Ada', 'Cy']);
  const bad = await call('database_query', { database_id: PAGE_ID, view: 'nope' });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /Unknown view "nope". Views: "Table", "Open only"/);
});

test('database_query: bad input is a readable tool error, nothing sent', async () => {
  const { stub, call } = setup();
  const before = stub.calls.length;
  const r = await call('database_query', { database_id: PAGE_ID, where: { Staus: 'x' } });
  assert.equal(r.isError, true);
  assert.match(r.text, /Unknown column "Staus". Columns in this database: "Name"/);
  assert.equal(stub.calls.slice(before).some((c) => c.path === '/tables/rows/query'), false);
  assert.equal((await call('database_query', { database_id: PAGE_ID, where: { Status: 'Zed' } })).isError, true);
});

test('database_query limit is capped at 500 by the schema', async () => {
  const { tools } = setup();
  const schema = tools.get('database_query')!.config.inputSchema;
  assert.throws(() => schema.parse({ database_id: 'x', limit: 501 }));
  assert.throws(() => schema.parse({ database_id: 'x', limit: 0 }));
  schema.parse({ database_id: 'x', limit: 500 });
});

test('database_add_rows: coerces friendly values to cells', async () => {
  const { stub, call } = setup();
  const r = await call('database_add_rows', {
    database_id: PAGE_ID,
    rows: [{ Name: 'Dee', Amount: '1,250.5', Done: 'yes', Due: '2026-12-31', Status: 'done', Tags: ['alpha', 'beta'], Site: 'https://x.test', Email: 'd@x.test', Phone: '555', Related: LINK_ID }],
  });
  assert.equal(r.isError, false);
  assert.equal(r.json.added, 1);
  assert.deepEqual(stub.rows[0].cells, {
    title001: 'Dee', amount01: 1250.5, done0001: true, due00001: { start: '2026-12-31' }, status01: 'optdone1',
    tags0001: ['tagalpha', 'tagbeta1'], site0001: 'https://x.test', mail0001: 'd@x.test', tel00001: '555', link0001: { pageId: LINK_ID },
  });
  assert.deepEqual(r.json.row_ids, [stub.rows[0].id]);
});

test('database_add_rows: unknown column and unknown option are errors that list valid ones; nothing is written', async () => {
  const { stub, call } = setup();
  const a = await call('database_add_rows', { database_id: PAGE_ID, rows: [{ Name: 'x', Colour: 'red' }] });
  assert.equal(a.isError, true);
  assert.match(a.text, /Unknown column "Colour". Columns in this database: "Name", "Amount"/);
  const b = await call('database_add_rows', { database_id: PAGE_ID, rows: [{ Name: 'ok' }, { Name: 'x', Status: 'Blocked' }] });
  assert.equal(b.isError, true);
  assert.match(b.text, /Row 2: Column "Status" \(select\): unknown option "Blocked". Valid options: "Open", "Done", "Stuck, waiting"\. .*create_options: true/);
  assert.equal(stub.rows.length, 0);
  assert.equal(stub.calls.some((c) => c.path === '/tables/rows/create'), false);
});

test('database_add_rows with create_options adds the option first, then the row', async () => {
  const { stub, call } = setup();
  const r = await call('database_add_rows', {
    database_id: PAGE_ID,
    create_options: true,
    rows: [{ Name: 'A', Status: 'Waiting' }, { Name: 'B', Status: 'waiting' }, { Name: 'C', Tags: ['gamma'] }],
  });
  assert.equal(r.isError, false, r.text);
  const paths = stub.calls.map((c) => c.path);
  assert.ok(paths.indexOf('/tables/properties/update') < paths.indexOf('/tables/rows/create'));
  assert.equal(paths.filter((p) => p === '/tables/properties/update').length, 2);
  const upd = stub.calls.find((c) => c.path === '/tables/properties/update' && c.body.propertyId === 'status01')!;
  assert.equal(upd.body.typeOptions.options.length, 4);
  assert.deepEqual(upd.body.typeOptions.options[0], { id: 'optopen1', name: 'Open', color: 'blue' });
  assert.deepEqual(r.json.created_options, { Status: ['Waiting'], Tags: ['gamma'] });
  const waiting = stub.properties.find((p) => p.id === 'status01')!.typeOptions.options[3];
  assert.equal(waiting.name, 'Waiting');
  assert.equal(stub.rows[0].cells.status01, waiting.id);
  assert.equal(stub.rows[1].cells.status01, waiting.id);
  assert.equal(stub.properties.find((p) => p.id === 'tags0001')!.typeOptions.options.length, 3);
});

test('database_add_rows with create_options still refuses other bad values before touching columns', async () => {
  const { stub, call } = setup();
  const r = await call('database_add_rows', { database_id: PAGE_ID, create_options: true, rows: [{ Status: 'Brand new', Amount: 'abc' }] });
  assert.equal(r.isError, true);
  assert.match(r.text, /not a number/);
  assert.equal(stub.calls.some((c) => c.path === '/tables/properties/update'), false);
});

test('database_add_rows batches large lists under the row and size limits', async () => {
  const { stub, call } = setup();
  const rows = Array.from({ length: 1300 }, (_, i) => ({ Name: `Person ${i}`, Amount: i }));
  const r = await call('database_add_rows', { database_id: PAGE_ID, rows });
  assert.equal(r.isError, false, r.text);
  const creates = stub.calls.filter((c) => c.path === '/tables/rows/create');
  assert.ok(creates.length >= 3);
  for (const c of creates) assert.ok(c.body.rows.length <= 1000);
  assert.equal(stub.rows.length, 1300);
  assert.equal(r.json.added, 1300);
  assert.deepEqual(stub.rows.map((x) => x.cells.title001), rows.map((x) => x.Name));
  // fat rows split by size
  stub.rows = [];
  stub.calls = [];
  const fat = Array.from({ length: 300 }, (_, i) => ({ Name: 'x'.repeat(8000) + i }));
  const f = await call('database_add_rows', { database_id: PAGE_ID, rows: fat });
  assert.equal(f.isError, false, f.text);
  const fatCalls = stub.calls.filter((c) => c.path === '/tables/rows/create');
  assert.ok(fatCalls.length > 1);
  for (const c of fatCalls) assert.ok(JSON.stringify(c.body).length < 1024 * 1024);
  assert.equal(stub.rows.length, 300);
});

test('database_add_rows: a server refusal mid-way reports progress and uses column names', async () => {
  const { stub, call } = setup();
  stub.failOnCall = { path: '/tables/rows/create', nth: 2, status: 400, message: 'rows[3].cells.amount01: expected number' };
  const rows = Array.from({ length: 600 }, (_, i) => ({ Name: `P${i}` }));
  const r = await call('database_add_rows', { database_id: PAGE_ID, rows });
  assert.equal(r.isError, true);
  assert.match(r.text, /items 501-600 of 600/);
  assert.match(r.text, /cells\."Amount": expected number/);
  assert.match(r.text, /first 500 of 600 were already saved/);
  assert.equal(stub.rows.length, 500);
});

test('write tools refuse read-only and trashed databases up front', async () => {
  const { stub, call } = setup();
  stub.canEdit = false;
  const a = await call('database_add_rows', { database_id: PAGE_ID, rows: [{ Name: 'x' }] });
  assert.match(a.text, /not allowed to edit/);
  stub.canEdit = true;
  stub.deletedAt = '2026-12-01';
  const b = await call('database_delete_rows', { database_id: PAGE_ID, row_ids: ['r1'] });
  assert.match(b.text, /in the trash/);
  assert.equal(stub.calls.some((c) => c.path.startsWith('/tables/rows/')), false);
  // reading still works
  assert.equal((await call('database_get', { database_id: PAGE_ID })).json.in_trash, true);
});

test('database_update_rows: patches cells, null clears, coercion applies', async () => {
  const { stub, call } = setup();
  seed(stub);
  const r = await call('database_update_rows', {
    database_id: PAGE_ID,
    updates: [
      { row_id: 'r1', set: { Status: 'Done', Amount: '99', Tags: null, Due: '2027-01-02' } },
      { row_id: 'r2', set: { Done: 'no' } },
    ],
  });
  assert.equal(r.isError, false, r.text);
  const sent = stub.calls.find((c) => c.path === '/tables/rows/update')!.body;
  assert.deepEqual(sent.updates[0], { rowId: 'r1', cells: { status01: 'optdone1', amount01: 99, tags0001: null, due00001: { start: '2027-01-02' } } });
  assert.deepEqual(stub.rows[0].cells.tags0001, undefined);
  assert.equal(stub.rows[0].cells.status01, 'optdone1');
  assert.equal(stub.rows[1].cells.done0001, false);
  assert.equal(r.json.updated, 2);
});

test('database_update_rows: errors name the row; create_options works; empty set refused', async () => {
  const { stub, call } = setup();
  seed(stub);
  const a = await call('database_update_rows', { database_id: PAGE_ID, updates: [{ row_id: 'r1', set: { Status: 'Nope' } }] });
  assert.match(a.text, /Row r1: Column "Status" \(select\): unknown option "Nope"/);
  const b = await call('database_update_rows', { database_id: PAGE_ID, updates: [{ row_id: 'r1', set: { Status: 'Nope' } }], create_options: true });
  assert.equal(b.isError, false, b.text);
  assert.equal(b.json.created_options.Status[0], 'Nope');
  const c = await call('database_update_rows', { database_id: PAGE_ID, updates: [{ row_id: 'r1', set: {} }] });
  assert.match(c.text, /set is empty/);
  const d = await call('database_update_rows', { database_id: PAGE_ID, updates: [{ row_id: 'ghost', set: { Name: 'x' } }] });
  assert.equal(d.isError, true);
  assert.match(d.text, /404|not found/);
});

test('database_delete_rows is soft and database_restore_rows brings them back', async () => {
  const { stub, call } = setup();
  seed(stub);
  const d = await call('database_delete_rows', { database_id: PAGE_ID, row_ids: ['r1', 'r2'] });
  assert.equal(d.json.deleted, 2);
  assert.match(d.json.undo, /database_restore_rows/);
  assert.equal((await call('database_query', { database_id: PAGE_ID })).json.total, 1);
  const r = await call('database_restore_rows', { database_id: PAGE_ID, row_ids: ['r1'] });
  assert.equal(r.json.restored, 1);
  assert.equal(r.json.rows[0].values.Name, 'Ada');
  assert.equal((await call('database_query', { database_id: PAGE_ID })).json.total, 2);
  assert.equal(stub.calls.some((c) => /permanent|purge|hard/.test(c.path)), false);
});

test('database_delete_rows batches big id lists', async () => {
  const { stub, call } = setup();
  stub.rows = Array.from({ length: 1100 }, (_, i) => ({ id: `x${i}`, cells: {} }));
  const r = await call('database_delete_rows', { database_id: PAGE_ID, row_ids: stub.rows.map((x) => x.id) });
  assert.equal(r.isError, false);
  assert.equal(stub.calls.filter((c) => c.path === '/tables/rows/delete').length, 3);
  assert.ok(stub.rows.every((x) => x.deleted));
});

test('database_create turns names into the wire shape and returns the structure', async () => {
  const { stub, call } = setup();
  const r = await call('database_create', {
    space_id: '33333333-3333-4333-8333-333333333333',
    parent_page_id: 'parent1',
    title: 'Pipeline',
    columns: [
      { name: 'Name', type: 'text' },
      { name: 'Stage', type: 'select', options: ['Lead', { name: 'Won', color: 'green' }] },
      { name: 'Value', type: 'number', format: 'currency' },
      { name: 'Close', type: 'date', include_time: false },
    ],
  });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(stub.created, {
    spaceId: '33333333-3333-4333-8333-333333333333', title: 'Pipeline', parentPageId: 'parent1',
    properties: [
      { name: 'Name', type: 'text', isPrimary: true },
      { name: 'Stage', type: 'select', typeOptions: { options: [{ name: 'Lead', color: 'gray' }, { name: 'Won', color: 'green' }] } },
      { name: 'Value', type: 'number', typeOptions: { format: 'currency' } },
      { name: 'Close', type: 'date', typeOptions: { includeTime: false } },
    ],
  });
  assert.equal(r.json.title, 'Pipeline');
  assert.ok(r.json.columns.length > 0);
  const bare = await call('database_create', { space_id: '33333333-3333-4333-8333-333333333333', title: 'Plain' });
  assert.equal('properties' in stub.created, false);
  assert.equal(bare.isError, false);
  const bad = await call('database_create', { space_id: '33333333-3333-4333-8333-333333333333', title: 'X', columns: [{ name: 'a', type: 'text', options: ['q'] }] });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /options only apply/);
});

test('database_add_column creates a column, optionally after another by name', async () => {
  const { stub, call } = setup();
  const r = await call('database_add_column', {
    database_id: PAGE_ID,
    column: { name: 'Priority', type: 'select', options: ['High', 'Low'] },
    after_column: 'amount',
  });
  assert.equal(r.isError, false, r.text);
  const sent = stub.calls.find((c) => c.path === '/tables/properties/create')!.body;
  assert.equal(sent.afterPropertyId, 'amount01');
  assert.equal(sent.pageId, PAGE_ID);
  assert.deepEqual(sent.typeOptions.options.map((o: any) => o.name), ['High', 'Low']);
  assert.deepEqual(r.json.column.options, ['High', 'Low']);
  assert.equal(r.json.columns_now.at(-1), 'Priority');
  const bad = await call('database_add_column', { database_id: PAGE_ID, column: { name: 'Z', type: 'text' }, after_column: 'Nope' });
  assert.match(bad.text, /Unknown column "Nope"/);
  const tit = await call('database_add_column', { database_id: PAGE_ID, column: { name: 'Q', type: 'text', primary: true } });
  assert.equal(tit.isError, false);
  assert.equal(stub.calls.filter((c) => c.path === '/tables/properties/create').at(-1)!.body.isPrimary, undefined);
});

test('database_row_page makes or fetches the row page and returns its page id', async () => {
  const { stub, call } = setup();
  seed(stub);
  const a = await call('database_row_page', { database_id: PAGE_ID, row_id: 'r1' });
  assert.equal(a.isError, false, a.text);
  assert.equal(a.json.page_id, 'rowpage-r1');
  assert.equal(a.json.title, 'Ada');
  const b = await call('database_row_page', { database_id: PAGE_ID, row_id: 'r1' });
  assert.equal(b.json.page_id, 'rowpage-r1');
  const q = (await call('database_query', { database_id: PAGE_ID })).json;
  assert.deepEqual(q.rows[0].row_page, { id: 'rowpage-r1', slug_id: 'slugr1', title: 'Ada' });
  const bad = await call('database_row_page', { database_id: PAGE_ID, row_id: 'ghost' });
  assert.equal(bad.isError, true);
});

test('a missing database is a readable error', async () => {
  const { call } = setup();
  const r = await call('database_get', { database_id: 'nonexistent' });
  assert.equal(r.isError, true);
  assert.match(r.text, /Docmost refused: 404/);
});
