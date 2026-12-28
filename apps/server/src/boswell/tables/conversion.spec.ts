// BoswellOS databases (AGPL-3.0).
import { convertCells } from './conversion';

const opts = { options: [{ id: 'aaaaaaaa', name: 'Red', color: 'red' }, { id: 'bbbbbbbb', name: 'Blue', color: 'blue' }] };
const run = (from: any, to: any, values: unknown[]) =>
  convertCells(from, to, values.map((v, i) => ({ id: String(i), value: v })));

describe('convertCells', () => {
  it('text to number: parses, counts what cannot convert', () => {
    const r = run({ type: 'text', typeOptions: {} }, { type: 'number', typeOptions: { format: 'plain' } }, ['12', '$1,200.50', '50%', 'abc']);
    expect(r.results.map((x) => x.value)).toEqual([12, 1200.5, 50, null]);
    expect(r.lost).toBe(1);
    expect(r.results[3].lost).toBe(true);
  });

  it('number to text and back', () => {
    const a = run({ type: 'number', typeOptions: {} }, { type: 'text', typeOptions: {} }, [3, 4.5]);
    expect(a.results.map((x) => x.value)).toEqual(['3', '4.5']);
    expect(a.lost).toBe(0);
  });

  it('checkbox both directions', () => {
    expect(run({ type: 'text', typeOptions: {} }, { type: 'checkbox', typeOptions: {} }, ['yes', 'No', 'maybe']).results.map((x) => x.value)).toEqual([true, false, null]);
    expect(run({ type: 'checkbox', typeOptions: {} }, { type: 'text', typeOptions: {} }, [true, false]).results.map((x) => x.value)).toEqual(['Yes', 'No']);
    expect(run({ type: 'checkbox', typeOptions: {} }, { type: 'number', typeOptions: {} }, [true, false]).results.map((x) => x.value)).toEqual([1, 0]);
    expect(run({ type: 'number', typeOptions: {} }, { type: 'checkbox', typeOptions: {} }, [1, 0, 7]).results.map((x) => x.value)).toEqual([true, false, null]);
  });

  it('date from text and to text', () => {
    const r = run({ type: 'text', typeOptions: {} }, { type: 'date', typeOptions: { includeTime: false } }, ['2026-03-04', '3/4/2026', 'sometime']);
    expect(r.results.map((x) => x.value)).toEqual([{ start: '2026-03-04' }, { start: '2026-03-04' }, null]);
    expect(r.lost).toBe(1);
    const t = run({ type: 'date', typeOptions: {} }, { type: 'text', typeOptions: {} }, [{ start: '2026-03-04', end: '2026-03-05' }]);
    expect(t.results[0].value).toBe('2026-03-04 - 2026-03-05');
  });

  it('text to select creates the options it needs, reusing names ignoring case', () => {
    const r = run({ type: 'text', typeOptions: {} }, { type: 'select', typeOptions: opts }, ['red', 'Green', 'green']);
    const created = (r.typeOptions as any).options;
    expect(created).toHaveLength(3);
    expect(r.results[0].value).toBe('aaaaaaaa');
    expect(r.results[1].value).toBe(r.results[2].value);
    expect(created[2].name).toBe('Green');
    expect(r.lost).toBe(0);
  });

  it('text to multiSelect splits on commas', () => {
    const r = run({ type: 'text', typeOptions: {} }, { type: 'multiSelect', typeOptions: { options: [] } }, ['a, b ,a', '']);
    expect((r.typeOptions as any).options.map((o: any) => o.name)).toEqual(['a', 'b']);
    expect((r.results[0].value as string[]).length).toBe(2);
  });

  it('select to multiSelect keeps ids; multiSelect to select takes the first', () => {
    const a = run({ type: 'select', typeOptions: opts }, { type: 'multiSelect', typeOptions: opts }, ['bbbbbbbb']);
    expect(a.results[0].value).toEqual(['bbbbbbbb']);
    const b = run({ type: 'multiSelect', typeOptions: opts }, { type: 'select', typeOptions: opts }, [['bbbbbbbb', 'aaaaaaaa']]);
    expect(b.results[0].value).toBe('bbbbbbbb');
  });

  it('select to text uses the option name', () => {
    expect(run({ type: 'select', typeOptions: opts }, { type: 'text', typeOptions: {} }, ['aaaaaaaa', 'zzzzzzzz']).results.map((x) => x.value)).toEqual(['Red', null]);
  });

  it('url/email/phone validate; page cannot convert', () => {
    expect(run({ type: 'text', typeOptions: {} }, { type: 'email', typeOptions: {} }, ['a@b.co', 'nope']).lost).toBe(1);
    const p = run({ type: 'page', typeOptions: {} }, { type: 'text', typeOptions: {} }, [{ pageId: '0194d7f2-aaaa-7bbb-8ccc-0123456789ab' }]);
    expect(p.lost).toBe(1);
    expect(run({ type: 'text', typeOptions: {} }, { type: 'page', typeOptions: {} }, ['x']).lost).toBe(1);
  });

  it('empty cells are never lost', () => {
    const r = run({ type: 'text', typeOptions: {} }, { type: 'number', typeOptions: {} }, [null]);
    expect(r.lost).toBe(0);
  });

  it('counts as lost: a name cut to the option-name limit, and a second chosen option dropped', () => {
    const long = 'x'.repeat(150);
    const a = run({ type: 'text', typeOptions: {} }, { type: 'select', typeOptions: { options: [] } }, [long, 'short']);
    expect(a.lost).toBe(1);
    expect(a.results[0]).toMatchObject({ lost: true });
    expect(typeof a.results[0].value).toBe('string'); // kept (shortened), not cleared
    expect((a.typeOptions as any).options[0].name).toHaveLength(100);
    const m = run({ type: 'text', typeOptions: {} }, { type: 'multiSelect', typeOptions: { options: [] } }, [`${long}, ok`]);
    expect(m.lost).toBe(1);
    const b = run({ type: 'multiSelect', typeOptions: opts }, { type: 'select', typeOptions: opts }, [['aaaaaaaa', 'bbbbbbbb'], ['bbbbbbbb']]);
    expect(b.lost).toBe(1);
    expect(b.results[0]).toEqual({ id: '0', value: 'aaaaaaaa', lost: true });
    expect(b.results[1].lost).toBe(false);
  });
});
