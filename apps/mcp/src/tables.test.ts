import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TableError,
  buildColumn,
  buildColumns,
  cellToHuman,
  chunkBySize,
  cleanDate,
  coerceCell,
  coerceRows,
  describeColumn,
  describeView,
  findColumn,
  findView,
  humanizeServerMessage,
  parseBool,
  parseNumber,
  rowToHuman,
  translateSort,
  translateWhere,
  typeOptionsWithNewOptions,
  TYPES,
  COLUMN_TYPES,
} from './tables.js';
import { LINK_ID, props } from './fixture.js';

const P = props();
const col = (n: string) => findColumn(P, n);
const throwsTable = (fn: () => unknown, re: RegExp) =>
  assert.throws(fn, (e: any) => e instanceof TableError && re.test(e.message), String(re));

test('registry has a handler for every column type', () => {
  for (const t of COLUMN_TYPES) assert.ok(TYPES[t], t);
  assert.equal(Object.keys(TYPES).length, COLUMN_TYPES.length);
});

// ---------- names ----------

test('findColumn is case and space insensitive and lists valid names on a miss', () => {
  assert.equal(findColumn(P, '  status ').id, 'status01');
  throwsTable(() => findColumn(P, 'Staus'), /Unknown column "Staus".*"Name", "Amount", "Done"/);
});

test('findView lists the views on a miss', () => {
  const views = [{ id: 'v1', name: 'Table' }, { id: 'v2', name: 'Open items' }];
  assert.equal(findView(views, 'open ITEMS').id, 'v2');
  throwsTable(() => findView(views, 'x'), /Views: "Table", "Open items"/);
});

// ---------- cells: to human and back, every type ----------

test('text, url, email, phone round trip', () => {
  for (const n of ['Name', 'Site', 'Email', 'Phone']) {
    const p = col(n);
    const v = n === 'Email' ? 'a@b.co' : 'hello';
    assert.equal(coerceCell(p, `  ${v} `), v);
    assert.equal(cellToHuman(p, v), v);
  }
  assert.equal(coerceCell(col('Name'), 42), '42');
  throwsTable(() => coerceCell(col('Name'), { a: 1 }), /Column "Name" \(text\): expected text/);
  throwsTable(() => coerceCell(col('Email'), 'nope'), /Column "Email" \(email\): "nope" is not an email/);
});

test('number: numbers, numeric strings, commas and dollar signs', () => {
  const p = col('Amount');
  assert.equal(coerceCell(p, 12.5), 12.5);
  assert.equal(coerceCell(p, '1,250.50'), 1250.5);
  assert.equal(coerceCell(p, '$30'), 30);
  assert.equal(coerceCell(p, '-4'), -4);
  assert.equal(coerceCell(p, 0), 0);
  assert.equal(cellToHuman(p, 7), 7);
  throwsTable(() => coerceCell(p, '50%'), /Column "Amount" \(number\): "50%" is not a number/);
  throwsTable(() => coerceCell(p, 'abc'), /is not a number/);
  throwsTable(() => coerceCell(p, true), /is not a number/);
  throwsTable(() => coerceCell(p, Infinity), /is not a number/);
});

test('checkbox: yes/no words, booleans, 1/0; false is a real value', () => {
  const p = col('Done');
  for (const y of [true, 'yes', 'Yes', 'TRUE', 'y', '1', 1, 'checked']) assert.equal(coerceCell(p, y), true, String(y));
  for (const n of [false, 'no', 'False', 'n', '0', 0, 'unchecked']) assert.equal(coerceCell(p, n), false, String(n));
  throwsTable(() => coerceCell(p, 'maybe'), /Column "Done" \(checkbox\): "maybe" is not yes\/no/);
  assert.equal(cellToHuman(p, true), true);
  assert.equal(cellToHuman(p, undefined), null);
});

test('date: strings, datetimes, ranges, bad dates', () => {
  const p = col('Due');
  assert.deepEqual(coerceCell(p, '2026-12-31'), { start: '2026-12-31' });
  assert.deepEqual(coerceCell(p, '2026-12-31 09:30'), { start: '2026-12-31T09:30' });
  assert.deepEqual(coerceCell(p, '2026-12-31T09:30:00Z'), { start: '2026-12-31T09:30:00Z' });
  assert.deepEqual(coerceCell(p, { start: '2026-12-01', end: '2026-12-05' }), { start: '2026-12-01', end: '2026-12-05' });
  assert.deepEqual(coerceCell(p, { start: '2026-12-01', end: '' }), { start: '2026-12-01' });
  throwsTable(() => coerceCell(p, 'tomorrow'), /Column "Due" \(date\): "tomorrow" is not a date. Use YYYY-MM-DD/);
  throwsTable(() => coerceCell(p, '2026-02-30'), /is not a date/);
  throwsTable(() => coerceCell(p, '2026-13-01'), /is not a date/);
  throwsTable(() => coerceCell(p, '2026-12-01T25:00'), /is not a date/);
  throwsTable(() => coerceCell(p, { start: '2026-12-05', end: '2026-12-01' }), /end .* before the start/);
  throwsTable(() => coerceCell(p, { start: 'x' }), /"start" "x" is not a date/);
  assert.equal(cellToHuman(p, { start: '2026-12-31' }), '2026-12-31');
  assert.deepEqual(cellToHuman(p, { start: '2026-12-01', end: '2026-12-05' }), { start: '2026-12-01', end: '2026-12-05' });
  assert.equal(cleanDate('2024-02-29'), '2024-02-29');
  assert.equal(cleanDate('2025-02-29'), null);
});

test('select: name to id, case insensitive, ids accepted, errors list options', () => {
  const p = col('Status');
  assert.equal(coerceCell(p, 'done'), 'optdone1');
  assert.equal(coerceCell(p, ' Stuck, waiting '), 'optstuck');
  assert.equal(coerceCell(p, 'optopen1'), 'optopen1');
  assert.equal(cellToHuman(p, 'optdone1'), 'Done');
  assert.equal(cellToHuman(p, 'gone0000'), 'gone0000');
  throwsTable(
    () => coerceCell(p, 'Maybe'),
    /Column "Status" \(select\): unknown option "Maybe". Valid options: "Open", "Done", "Stuck, waiting"\./,
  );
  throwsTable(() => coerceCell(p, ['Open', 'Done']), /pick exactly one option/);
  assert.equal(coerceCell(p, ['Open']), 'optopen1');
});

test('multiSelect: lists, comma strings, dedupe, names with commas', () => {
  const p = col('Tags');
  assert.deepEqual(coerceCell(p, ['alpha', 'BETA', 'alpha']), ['tagalpha', 'tagbeta1']);
  assert.deepEqual(coerceCell(p, 'alpha, beta'), ['tagalpha', 'tagbeta1']);
  assert.deepEqual(coerceCell(p, 'beta'), ['tagbeta1']);
  assert.deepEqual(cellToHuman(p, ['tagbeta1', 'tagalpha']), ['beta', 'alpha']);
  throwsTable(() => coerceCell(p, ['alpha', 'gamma']), /unknown option "gamma". Valid options: "alpha", "beta"/);
  const s = col('Status');
  const withComma = { ...s, type: 'multiSelect' };
  assert.deepEqual(coerceCell(withComma, 'Stuck, waiting'), ['optstuck']);
});

test('page: uuid, {pageId}, {page_id}; slugs refused', () => {
  const p = col('Related');
  assert.deepEqual(coerceCell(p, LINK_ID), { pageId: LINK_ID });
  assert.deepEqual(coerceCell(p, { pageId: LINK_ID }), { pageId: LINK_ID });
  assert.deepEqual(coerceCell(p, { page_id: LINK_ID }), { pageId: LINK_ID });
  throwsTable(() => coerceCell(p, 'abc123xyz'), /expected a page id/);
  assert.deepEqual(cellToHuman(p, { pageId: LINK_ID }), { pageId: LINK_ID });
});

test('empty inputs clear (null) for every type', () => {
  for (const p of P) {
    for (const e of [null, undefined, '', '  ', []]) assert.equal(coerceCell(p, e), null, `${p.name} ${JSON.stringify(e)}`);
    assert.equal(cellToHuman(p, undefined), null);
    assert.equal(cellToHuman(p, null), null);
  }
});

test('unknown future types fail clearly on write and pass through on read', () => {
  const odd = { id: 'odd00001', name: 'Who', type: 'person', isPrimary: false };
  throwsTable(() => coerceCell(odd, 'x'), /type "person", which this connector cannot/);
  assert.deepEqual(cellToHuman(odd, ['u1']), ['u1']);
});

test('parseNumber and parseBool edges', () => {
  assert.equal(parseNumber('.5'), 0.5);
  assert.equal(parseNumber('1e3'), 1000);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber('1 2'), null);
  assert.equal(parseBool('Y'), true);
  assert.equal(parseBool('perhaps'), null);
  assert.equal(parseBool(2), null);
});

// ---------- rows ----------

test('rowToHuman keys by column name, nulls for empties, row page', () => {
  const h = rowToHuman(P, {
    id: 'r1',
    cells: { title001: 'Ada', amount01: 5, done0001: true, due00001: { start: '2026-01-02' }, status01: 'optopen1', tags0001: ['tagalpha'] },
    rowPage: { id: 'p1', slugId: 'abc', title: 'Ada notes' },
  });
  assert.equal(h.row_id, 'r1');
  assert.deepEqual(h.row_page, { id: 'p1', slug_id: 'abc', title: 'Ada notes' });
  assert.equal(h.values.Name, 'Ada');
  assert.equal(h.values.Status, 'Open');
  assert.deepEqual(h.values.Tags, ['alpha']);
  assert.equal(h.values.Due, '2026-01-02');
  assert.equal(h.values.Site, null);
  assert.equal(Object.keys(h.values).length, P.length);
  assert.equal(rowToHuman(P, { id: 'r2', cells: {} }).row_page, null);
});

test('coerceRows: create skips empties, update turns them into null', () => {
  const rows = [{ Name: 'A', Notes: 1, Amount: '', Done: 'yes' }].map(({ Notes, ...r }) => r);
  const c = coerceRows(P, rows, ['Row 1'], { mode: 'create' });
  assert.deepEqual(c.cells[0], { title001: 'A', done0001: true });
  const u = coerceRows(P, rows, ['Row 1'], { mode: 'update' });
  assert.deepEqual(u.cells[0], { title001: 'A', amount01: null, done0001: true });
});

test('coerceRows: unknown column lists names; all problems reported together', () => {
  try {
    coerceRows(P, [{ Nmae: 'x' }, { Amount: 'abc', Status: 'Zed' }, { Done: 'yes' }], ['Row 1', 'Row 2', 'Row 3'], { mode: 'create', optionHint: 'HINT' });
    assert.fail('should throw');
  } catch (e: any) {
    assert.ok(e instanceof TableError);
    assert.match(e.message, /Nothing was written. 3 problems/);
    assert.match(e.message, /Row 1: Unknown column "Nmae". Columns in this database: "Name", "Amount"/);
    assert.match(e.message, /Row 2: Column "Amount" \(number\)/);
    assert.match(e.message, /Row 2: Column "Status" \(select\): unknown option "Zed". Valid options: "Open", "Done", "Stuck, waiting"\. HINT/);
    assert.doesNotMatch(e.message, /Row 3/);
  }
});

test('coerceRows: same column twice in one row, non-object row, error cap', () => {
  throwsTable(() => coerceRows(P, [{ Name: 'a', ' name ': 'b' }], ['Row 1'], { mode: 'create' }), /appears twice/);
  throwsTable(() => coerceRows(P, ['x' as any], ['Row 1'], { mode: 'create' }), /expected an object/);
  const many = Array.from({ length: 15 }, () => ({ Nope: 1 }));
  throwsTable(() => coerceRows(P, many, many.map((_, i) => `Row ${i + 1}`), { mode: 'create' }), /15 problems[\s\S]*and 5 more/);
});

test('coerceRows with allowNewOptions records missing options once, case-insensitively', () => {
  const r = coerceRows(P, [{ Status: 'Waiting' }, { Status: 'waiting' }, { Status: 'Open' }, { Tags: ['alpha', 'new', 'New2'] }], ['1', '2', '3', '4'], {
    mode: 'create',
    allowNewOptions: true,
  });
  const st = r.missing.get('status01')!;
  assert.deepEqual(st.names, ['Waiting']);
  assert.deepEqual(r.missing.get('tags0001')!.names, ['new', 'New2']);
  assert.equal(r.cells[2].status01, 'optopen1');
});

test('typeOptionsWithNewOptions keeps ids and appends named options with colors', () => {
  const t = typeOptionsWithNewOptions(col('Status'), ['Waiting', 'Late']);
  assert.equal(t.options.length, 5);
  assert.deepEqual(t.options[0], { id: 'optopen1', name: 'Open', color: 'blue' });
  assert.deepEqual(Object.keys(t.options[3]).sort(), ['color', 'name']);
  assert.equal(t.options[3].name, 'Waiting');
  const n = typeOptionsWithNewOptions({ id: 'x', name: 'S', type: 'select', isPrimary: false }, ['a']);
  assert.equal(n.options[0].color, 'gray');
});

// ---------- filters ----------

const w = (where: unknown) => translateWhere(P, where);
const one = (where: unknown) => (w(where)!.conditions[0] as any);

test('where: empty and null give no filter', () => {
  assert.equal(w(undefined), null);
  assert.equal(w({}), null);
  throwsTable(() => w('x'), /where must be an object/);
});

test('where shorthand per type', () => {
  assert.deepEqual(one({ Name: 'Ada' }), { propertyId: 'title001', operator: 'is', value: 'Ada' });
  assert.deepEqual(one({ Name: null }), { propertyId: 'title001', operator: 'isEmpty' });
  assert.deepEqual(one({ Amount: 5 }), { propertyId: 'amount01', operator: 'eq', value: 5 });
  assert.deepEqual(one({ Done: true }), { propertyId: 'done0001', operator: 'isChecked' });
  assert.deepEqual(one({ Done: 'no' }), { propertyId: 'done0001', operator: 'isNotChecked' });
  assert.deepEqual(one({ Done: false }), { propertyId: 'done0001', operator: 'isNotChecked' });
  assert.deepEqual(one({ Done: { isNotChecked: false } }), { propertyId: 'done0001', operator: 'isChecked' });
  assert.deepEqual(one({ Due: '2026-12-31' }), { propertyId: 'due00001', operator: 'is', value: '2026-12-31' });
  assert.deepEqual(one({ Status: 'done' }), { propertyId: 'status01', operator: 'is', value: 'optdone1' });
  assert.deepEqual(one({ Status: ['Open', 'Done'] }), { propertyId: 'status01', operator: 'anyOf', value: ['optopen1', 'optdone1'] });
  assert.deepEqual(one({ Tags: 'beta' }), { propertyId: 'tags0001', operator: 'contains', value: 'tagbeta1' });
  assert.deepEqual(one({ Tags: ['beta', 'alpha'] }), { propertyId: 'tags0001', operator: 'anyOf', value: ['tagbeta1', 'tagalpha'] });
  assert.deepEqual(one({ Related: null }), { propertyId: 'link0001', operator: 'isEmpty' });
  throwsTable(() => w({ Related: LINK_ID }), /page columns can only be filtered with isEmpty/);
});

test('every operator of every type translates', () => {
  const sample: Record<string, any> = {
    text: 'x', number: 3, date: '2026-05-06', select: 'Open', multiSelect: 'alpha',
  };
  const cases: [string, string[]][] = [
    ['Name', ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty']],
    ['Site', ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty']],
    ['Email', ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty']],
    ['Phone', ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty']],
    ['Amount', ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty']],
    ['Done', ['isChecked', 'isNotChecked']],
    ['Due', ['is', 'before', 'after', 'onOrBefore', 'onOrAfter', 'isEmpty', 'isNotEmpty']],
    ['Status', ['is', 'isNot', 'anyOf', 'noneOf', 'isEmpty', 'isNotEmpty']],
    ['Tags', ['contains', 'notContains', 'anyOf', 'noneOf', 'isEmpty', 'isNotEmpty']],
    ['Related', ['isEmpty', 'isNotEmpty']],
  ];
  for (const [name, ops] of cases) {
    const p = col(name);
    for (const op of ops) {
      const noValue = ['isEmpty', 'isNotEmpty', 'isChecked', 'isNotChecked'].includes(op);
      const list = op === 'anyOf' || op === 'noneOf';
      let v: any = noValue ? true : sample[p.type === 'url' || p.type === 'email' || p.type === 'phone' ? 'text' : p.type];
      if (list) v = [v];
      const c = (translateWhere(P, { [name]: { [op]: v } })!.conditions[0]) as any;
      assert.equal(c.operator, op, `${name}.${op}`);
      assert.equal(c.propertyId, p.id);
      if (noValue) assert.equal('value' in c, false);
      else if (list) assert.ok(Array.isArray(c.value) && c.value.length === 1, `${name}.${op}`);
      else assert.notEqual(c.value, undefined, `${name}.${op}`);
    }
  }
});

test('operator values: select names to ids, list wrapping, number strings, date trimming', () => {
  assert.deepEqual(one({ Status: { noneOf: 'Open' } }).value, ['optopen1']);
  assert.equal(one({ Status: { isNot: 'Done' } }).value, 'optdone1');
  assert.equal(one({ Amount: { gt: '1,000' } }).value, 1000);
  assert.equal(one({ Due: { before: '2026-12-31T10:00' } }).value, '2026-12-31');
  assert.equal(one({ Name: { contains: 7 } }).value, '7');
});

test('operator lookup is case-insensitive and number symbols work', () => {
  assert.equal(one({ Name: { CONTAINS: 'x' } }).operator, 'contains');
  assert.equal(one({ Amount: { '>=': 3 } }).operator, 'gte');
  assert.equal(one({ Amount: { '!=': 3 } }).operator, 'neq');
});

test('flipping no-value operators with false', () => {
  assert.equal(one({ Name: { isEmpty: false } }).operator, 'isNotEmpty');
  assert.equal(one({ Done: { isChecked: false } }).operator, 'isNotChecked');
});

test('filter errors name the column and valid things', () => {
  throwsTable(() => w({ Nope: 1 }), /Unknown column "Nope"/);
  throwsTable(() => w({ Amount: { contains: 1 } }), /Column "Amount" \(number\) cannot be filtered with "contains". Operators for number: eq, neq, gt/);
  throwsTable(() => w({ Status: 'Zed' }), /Column "Status" \(select\): unknown option "Zed". Valid options: "Open"/);
  throwsTable(() => w({ Due: { before: 'soon' } }), /not a date/);
  throwsTable(() => w({ Amount: { gt: null } }), /needs a value/);
  throwsTable(() => w({ Amount: { gt: 'x' } }), /not a number/);
  throwsTable(() => w({ Name: {} }), /empty filter/);
});

test('several keys and operators are ANDed', () => {
  const g = w({ Status: 'Open', Amount: { gt: 1, lt: 9 } })!;
  assert.equal(g.op, 'and');
  assert.equal(g.conditions.length, 3);
});

test('$or builds an or group of single tests', () => {
  const g = w({ Done: false, $or: [{ Status: 'Open' }, { Status: 'Done' }, { Amount: { gt: 5 } }] })!;
  assert.equal(g.conditions.length, 2);
  const or = g.conditions[1] as any;
  assert.equal(or.op, 'or');
  assert.equal(or.conditions.length, 3);
  const single = w({ $or: [{ Status: 'Open' }] })!;
  assert.equal((single.conditions[0] as any).operator, 'is');
  throwsTable(() => w({ $or: [{ Status: 'Open', Done: true }] }), /exactly one column/);
  throwsTable(() => w({ $or: [] }), /\$or must be a list/);
  throwsTable(() => w({ $or: ['x'] }), /must be an object/);
});

test('too many conditions are refused', () => {
  const textOps = ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty'];
  const all = (vals: boolean) => Object.fromEntries(textOps.map((o) => [o, vals ? true : 'x']));
  throwsTable(
    () => w({ Name: all(false), Site: all(false), Email: all(false), Phone: all(false) }),
    /Too many filter conditions \(32, max 30\)/,
  );
});

// ---------- sorts ----------

test('sort: column names, default asc, builtin dates, limits', () => {
  assert.deepEqual(translateSort(P, { column: 'due' }), [{ propertyId: 'due00001', direction: 'asc' }]);
  assert.deepEqual(translateSort(P, [{ column: 'Amount', direction: 'DESC' }, { column: 'Name' }]), [
    { propertyId: 'amount01', direction: 'desc' },
    { propertyId: 'title001', direction: 'asc' },
  ]);
  assert.deepEqual(translateSort(P, { column: 'updated_at', direction: 'desc' }), [{ propertyId: 'updatedAt', direction: 'desc' }]);
  assert.deepEqual(translateSort(P, { column: 'createdAt' }), [{ propertyId: 'createdAt', direction: 'asc' }]);
  assert.equal(translateSort(P, undefined), undefined);
  assert.equal(translateSort(P, []), undefined);
  throwsTable(() => translateSort(P, { column: 'Zip' }), /Unknown sort column "Zip"/);
  throwsTable(() => translateSort(P, { column: 'Name', direction: 'up' }), /direction must be/);
  throwsTable(() => translateSort(P, Array.from({ length: 4 }, () => ({ column: 'Name' }))), /At most 3/);
});

// ---------- describing ----------

test('describeColumn and describeView translate ids back to names', () => {
  assert.deepEqual(describeColumn(col('Status')), { name: 'Status', type: 'select', is_title: false, options: ['Open', 'Done', 'Stuck, waiting'] });
  assert.equal(describeColumn(col('Name')).is_title, true);
  assert.equal(describeColumn(col('Due')).include_time, false);
  assert.equal(describeColumn(col('Amount')).format, 'plain');
  const v = describeView(P, {
    id: 'v1',
    name: 'Open',
    config: {
      filter: { op: 'and', conditions: [{ propertyId: 'status01', operator: 'anyOf', value: ['optopen1'] }, { op: 'or', conditions: [{ propertyId: 'done0001', operator: 'isChecked' }] }] },
      sorts: [{ propertyId: 'due00001', direction: 'asc' }],
      hidden: ['site0001'],
    },
  });
  assert.deepEqual(v, {
    name: 'Open',
    filter: { op: 'and', conditions: [{ column: 'Status', operator: 'anyOf', value: ['Open'] }, { op: 'or', conditions: [{ column: 'Done', operator: 'isChecked' }] }] },
    sort: [{ column: 'Due', direction: 'asc' }],
    hidden_columns: ['Site'],
  });
  assert.deepEqual(describeView(P, { id: 'v', name: 'T' }), { name: 'T', filter: null, sort: [] });
  assert.deepEqual(describeView(P, { id: 'b', name: 'B', type: 'board', config: { groupBy: 'status01' } }), {
    name: 'B', type: 'board', grouped_by: 'Status', filter: null, sort: [],
  });
  assert.deepEqual(describeView(P, { id: 'b', name: 'B', type: 'board' }), { name: 'B', type: 'board', filter: null, sort: [] });
});

// ---------- building columns ----------

test('buildColumn: every type, options and settings', () => {
  assert.deepEqual(buildColumn({ name: 'Notes', type: 'text' }), { name: 'Notes', type: 'text' });
  assert.deepEqual(buildColumn({ name: 'Cost', type: 'number', format: 'currency' }), { name: 'Cost', type: 'number', typeOptions: { format: 'currency' } });
  assert.deepEqual(buildColumn({ name: 'When', type: 'date', include_time: true }), { name: 'When', type: 'date', typeOptions: { includeTime: true } });
  assert.deepEqual(buildColumn({ name: 'S', type: 'select', options: ['a', { name: 'b', color: 'red' }] }), {
    name: 'S',
    type: 'select',
    typeOptions: { options: [{ name: 'a', color: 'gray' }, { name: 'b', color: 'red' }] },
  });
  assert.equal(buildColumn({ name: 'M', type: 'multi_select' as any }).type, 'multiSelect');
  assert.deepEqual((buildColumn({ name: 'M', type: 'multiSelect' }).typeOptions as any).options, []);
  for (const t of ['checkbox', 'url', 'email', 'phone', 'page'] as const) assert.equal(buildColumn({ name: t, type: t }).type, t);
  assert.equal(buildColumn({ name: 'T', type: 'text', primary: true }).isPrimary, true);
});

test('buildColumn errors', () => {
  throwsTable(() => buildColumn({ name: 'x', type: 'blob' }), /Unknown column type "blob". Types: text, number/);
  throwsTable(() => buildColumn({ name: ' ', type: 'text' }), /needs a name/);
  throwsTable(() => buildColumn({ name: 'x', type: 'text', options: ['a'] }), /options only apply/);
  throwsTable(() => buildColumn({ name: 'x', type: 'text', format: 'plain' }), /format only applies/);
  throwsTable(() => buildColumn({ name: 'x', type: 'number', format: 'hex' }), /format must be one of/);
  throwsTable(() => buildColumn({ name: 'x', type: 'text', include_time: true }), /include_time only applies/);
  throwsTable(() => buildColumn({ name: 'x', type: 'select', options: ['a', 'A'] }), /listed twice/);
  throwsTable(() => buildColumn({ name: 'x', type: 'select', options: [{ name: 'a', color: 'mauve' }] }), /color "mauve" is not allowed/);
  throwsTable(() => buildColumn({ name: 'x', type: 'number', primary: true }), /title column must be type text/);
});

test('buildColumns: title column rules and duplicate names', () => {
  const a = buildColumns([{ name: 'Name', type: 'text' }, { name: 'Age', type: 'number' }]);
  assert.equal(a[0].isPrimary, true);
  const b = buildColumns([{ name: 'Age', type: 'number' }]);
  assert.equal(b.some((c) => c.isPrimary), false);
  const c = buildColumns([{ name: 'Who', type: 'text', primary: true }, { name: 'Age', type: 'number' }]);
  assert.equal(c[0].isPrimary, true);
  throwsTable(() => buildColumns([{ name: 'a', type: 'text', primary: true }, { name: 'b', type: 'text', primary: true }]), /Only one column/);
  throwsTable(() => buildColumns([{ name: 'a', type: 'text' }, { name: 'A', type: 'number' }]), /listed twice/);
  throwsTable(() => buildColumns([{ name: 'Name', type: 'number' }]), /called "Name" exists but is not text/);
});

// ---------- batching ----------

test('chunkBySize splits by count and by bytes, keeps order', () => {
  const items = Array.from({ length: 1201 }, (_, i) => ({ i }));
  const b = chunkBySize(items, { maxItems: 500 });
  assert.deepEqual(b.map((x) => x.length), [500, 500, 201]);
  assert.deepEqual(b.flat(), items);
  const big = Array.from({ length: 10 }, (_, i) => ({ cells: { a: 'x'.repeat(300) }, i }));
  const c = chunkBySize(big, { maxItems: 500, maxBytes: 1000 });
  assert.ok(c.length > 1);
  assert.deepEqual(c.flat(), big);
  for (const batch of c) assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 1000 + batch.length + 2);
  assert.deepEqual(chunkBySize([]), []);
  throwsTable(() => chunkBySize([{ a: 'x'.repeat(2000) }], { maxBytes: 1000 }), /Item 1 is too large/);
});

test('default batch limits stay under the contract (1000 rows, 1 MiB)', () => {
  const rows = Array.from({ length: 2500 }, () => ({ cells: { title001: 'x'.repeat(2000) } }));
  for (const batch of chunkBySize(rows)) {
    assert.ok(batch.length <= 1000);
    assert.ok(Buffer.byteLength(JSON.stringify({ pageId: 'p', rows: batch })) < 1024 * 1024);
  }
});

test('humanizeServerMessage swaps property ids for column names', () => {
  const msg = 'rows[2].cells.amount01: expected number; status01 invalid; xamount01 untouched';
  assert.equal(
    humanizeServerMessage(msg, P),
    'rows[2].cells."Amount": expected number; "Status" invalid; xamount01 untouched',
  );
});
