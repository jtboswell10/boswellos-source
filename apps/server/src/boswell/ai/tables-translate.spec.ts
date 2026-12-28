// BoswellOS AI panel (AGPL-3.0). Unit tests: the translation between names and
// ids that the chat shares with the bot connector (apps/mcp/src/tables.ts).
import {
  Property,
  TableError,
  cellToHuman,
  coerceRows,
  findColumn,
  findView,
  translateSort,
  translateWhere,
} from './tables-translate';

const opts = (names: string[]) => names.map((n, i) => ({ id: `opt${i}aaaaa`, name: n, color: 'gray' }));

const props: Property[] = [
  { id: 'name0001', name: 'Name', type: 'text', isPrimary: true },
  { id: 'status01', name: 'Status', type: 'select', isPrimary: false, typeOptions: { options: opts(['New', 'Follow-up', 'Won, big']) } },
  { id: 'tags0001', name: 'Tags', type: 'multiSelect', isPrimary: false, typeOptions: { options: opts(['red', 'blue', 'green']) } },
  { id: 'amount01', name: 'Amount', type: 'number', isPrimary: false, typeOptions: { format: 'currency' } },
  { id: 'due00001', name: 'Due', type: 'date', isPrimary: false },
  { id: 'paid0001', name: 'Paid', type: 'checkbox', isPrimary: false },
  { id: 'mail0001', name: 'Email', type: 'email', isPrimary: false },
  { id: 'notes001', name: 'Notes', type: 'text', isPrimary: false },
];
const id = (name: string) => findColumn(props, name).id;
const optId = (col: string, name: string) => (props.find((p) => p.name === col)!.typeOptions.options as any[]).find((o) => o.name === name).id;

describe('names to ids, friendly values to cells', () => {
  it('finds columns ignoring case and spacing, and lists the real ones when wrong', () => {
    expect(findColumn(props, '  status ').id).toBe('status01');
    expect(() => findColumn(props, 'Stage')).toThrow('Unknown column "Stage". Columns in this database: "Name", "Status", "Tags", "Amount", "Due", "Paid", "Email", "Notes".');
  });

  it('turns option names into option ids', () => {
    const { cells } = coerceRows(props, [{ Status: 'follow-up', Tags: ['Red', 'blue'] }], ['Row 1'], { mode: 'create' });
    expect(cells[0][id('Status')]).toBe(optId('Status', 'Follow-up'));
    expect(cells[0][id('Tags')]).toEqual([optId('Tags', 'red'), optId('Tags', 'blue')]);
  });

  it('keeps an option name with a comma whole, and splits a plain list of names', () => {
    const { cells } = coerceRows(props, [{ Status: 'Won, big', Tags: 'red, green' }], ['Row 1'], { mode: 'create' });
    expect(cells[0][id('Status')]).toBe(optId('Status', 'Won, big'));
    expect(cells[0][id('Tags')]).toEqual([optId('Tags', 'red'), optId('Tags', 'green')]);
  });

  it('refuses an unknown choice with the valid ones, and writes nothing', () => {
    expect(() => coerceRows(props, [{ Name: 'A' }, { Status: 'Lost' }], ['Row 1', 'Row 2'], { mode: 'create' })).toThrow(
      'Nothing was written. 1 problem:\nRow 2: Column "Status" (select): unknown option "Lost". Valid options: "New", "Follow-up", "Won, big".',
    );
  });

  it('reads numbers, dates, yes/no and ranges the friendly way', () => {
    const { cells } = coerceRows(
      props,
      [{ Amount: '$1,250.50', Due: '2026-12-31', Paid: 'yes', Email: ' a@b.co ' }, { Due: { start: '2026-12-01', end: '2026-12-05' } }],
      ['Row 1', 'Row 2'],
      { mode: 'create' },
    );
    expect(cells[0]).toEqual({ amount01: 1250.5, due00001: { start: '2026-12-31' }, paid0001: true, mail0001: 'a@b.co' });
    expect(cells[1].due00001).toEqual({ start: '2026-12-01', end: '2026-12-05' });
  });

  it('says what is wrong with a bad number, date or email', () => {
    expect(() => coerceRows(props, [{ Amount: 'lots' }], ['Row 1'], { mode: 'create' })).toThrow(/Column "Amount" \(number\): "lots" is not a number/);
    expect(() => coerceRows(props, [{ Due: '2026-02-31' }], ['Row 1'], { mode: 'create' })).toThrow(/"2026-02-31" is not a date/);
    expect(() => coerceRows(props, [{ Email: 'nope' }], ['Row 1'], { mode: 'create' })).toThrow(/is not an email address/);
  });

  it('create leaves empty values out; update turns them into clears', () => {
    expect(coerceRows(props, [{ Name: 'A', Amount: '' }], ['Row 1'], { mode: 'create' }).cells[0]).toEqual({ name0001: 'A' });
    expect(coerceRows(props, [{ Amount: null, Tags: [] }], ['Row 1'], { mode: 'update' }).cells[0]).toEqual({ amount01: null, tags0001: null });
  });

  it('shows cells as people read them', () => {
    expect(cellToHuman(props[1], optId('Status', 'New'))).toBe('New');
    expect(cellToHuman(props[2], [optId('Tags', 'red'), optId('Tags', 'blue')])).toEqual(['red', 'blue']);
    expect(cellToHuman(props[4], { start: '2026-12-31' })).toBe('2026-12-31');
    expect(cellToHuman(props[4], { start: '2026-12-01', end: '2026-12-05' })).toEqual({ start: '2026-12-01', end: '2026-12-05' });
    expect(cellToHuman(props[5], undefined)).toBeNull();
  });
});

describe('filters, sorts and views by name', () => {
  it('translates shorthand and operators', () => {
    const f = translateWhere(props, { Status: 'New', Amount: { gt: 100 }, Paid: false });
    expect(f).toEqual({
      op: 'and',
      conditions: [
        { propertyId: 'status01', operator: 'is', value: optId('Status', 'New') },
        { propertyId: 'amount01', operator: 'gt', value: 100 },
        { propertyId: 'paid0001', operator: 'isNotChecked' },
      ],
    });
  });

  it('a bare false on a checkbox means not checked, and an explicit isEmpty false still flips', () => {
    const f: any = translateWhere(props, { Paid: false, Notes: { isEmpty: false } } as any);
    expect(f.conditions[0]).toEqual({ propertyId: 'paid0001', operator: 'isNotChecked' });
    expect(translateWhere(props, { Paid: true })).toEqual({ op: 'and', conditions: [{ propertyId: 'paid0001', operator: 'isChecked' }] });
    expect(translateWhere(props, { Paid: { isChecked: false } })).toEqual({ op: 'and', conditions: [{ propertyId: 'paid0001', operator: 'isNotChecked' }] });
  });

  it('turns an anyOf list of names into ids, and $or into a group', () => {
    const f: any = translateWhere(props, { Tags: { anyOf: ['red', 'green'] }, $or: [{ Status: 'New' }, { Status: 'Won, big' }] });
    expect(f.conditions[0]).toEqual({ propertyId: 'tags0001', operator: 'anyOf', value: [optId('Tags', 'red'), optId('Tags', 'green')] });
    expect(f.conditions[1].op).toBe('or');
    expect(f.conditions[1].conditions).toHaveLength(2);
  });

  it('refuses a wrong operator and an unknown column', () => {
    expect(() => translateWhere(props, { Amount: { contains: '1' } })).toThrow(/cannot be filtered with "contains"\. Operators for number: eq, neq/);
    expect(() => translateWhere(props, { Stage: 'x' })).toThrow(TableError);
    expect(translateWhere(props, undefined)).toBeNull();
  });

  it('translates sorts, including createdAt, and limits them to three', () => {
    expect(translateSort(props, { column: 'due', direction: 'desc' })).toEqual([{ propertyId: 'due00001', direction: 'desc' }]);
    expect(translateSort(props, [{ column: 'created_at' }])).toEqual([{ propertyId: 'createdAt', direction: 'asc' }]);
    expect(() => translateSort(props, [{ column: 'Name' }, { column: 'Due' }, { column: 'Paid' }, { column: 'Amount' }])).toThrow(/At most 3/);
  });

  it('finds a view by name', () => {
    const views: any[] = [{ id: 'v1', name: 'All' }, { id: 'v2', name: 'Unpaid' }];
    expect(findView(views, 'unpaid').id).toBe('v2');
    expect(() => findView(views, 'Late')).toThrow('Unknown view "Late". Views: "All", "Unpaid".');
  });
});
