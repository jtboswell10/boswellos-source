// BoswellOS databases (AGPL-3.0).
import { normalizeTypeOptions, validateCell, OPERATORS } from './column-types';
import { COLUMN_TYPES, PropertyLike } from './tables.types';

const prop = (type: any, typeOptions: any = {}): PropertyLike => ({ id: 'abcd1234', name: 'P', type, typeOptions });
const sel = prop('select', { options: [{ id: 'opt11111', name: 'A', color: 'red' }, { id: 'opt22222', name: 'B', color: 'blue' }] });
const multi = { ...sel, type: 'multiSelect' } as PropertyLike;

describe('validateCell', () => {
  it('has operators for every column type', () => {
    for (const t of COLUMN_TYPES) expect(OPERATORS[t].length).toBeGreaterThan(0);
  });

  it('empty values clear the cell for every type', () => {
    for (const t of COLUMN_TYPES) {
      expect(validateCell(prop(t), null)).toEqual({ ok: true, value: null });
    }
    for (const t of ['text', 'url', 'email', 'phone', 'select']) {
      expect(validateCell(t === 'select' ? sel : prop(t), '')).toEqual({ ok: true, value: null });
    }
    expect(validateCell(multi, [])).toEqual({ ok: true, value: null });
  });

  it('text', () => {
    expect(validateCell(prop('text'), 'hi')).toEqual({ ok: true, value: 'hi' });
    expect(validateCell(prop('text'), 5).ok).toBe(false);
    expect(validateCell(prop('text'), 'x'.repeat(20001)).ok).toBe(false);
  });

  it('number', () => {
    expect(validateCell(prop('number'), 0)).toEqual({ ok: true, value: 0 });
    expect(validateCell(prop('number'), -1.5).ok).toBe(true);
    expect(validateCell(prop('number'), '5').ok).toBe(false);
    expect(validateCell(prop('number'), NaN).ok).toBe(false);
    expect(validateCell(prop('number'), Infinity).ok).toBe(false);
  });

  it('checkbox keeps false', () => {
    expect(validateCell(prop('checkbox'), false)).toEqual({ ok: true, value: false });
    expect(validateCell(prop('checkbox'), 'true').ok).toBe(false);
  });

  it('date', () => {
    const d = prop('date');
    expect(validateCell(d, { start: '2026-02-28' })).toEqual({ ok: true, value: { start: '2026-02-28' } });
    expect(validateCell(d, '2026-02-28')).toEqual({ ok: true, value: { start: '2026-02-28' } });
    expect(validateCell(d, { start: '2026-03-01T10:00:00Z', end: '2026-03-02T10:00:00Z' }).ok).toBe(true);
    expect(validateCell(d, { start: '2026-02-30' }).ok).toBe(false);
    expect(validateCell(d, { start: '2026-13-01' }).ok).toBe(false);
    expect(validateCell(d, { start: '2026-03-02', end: '2026-03-01' }).ok).toBe(false);
    expect(validateCell(d, { start: '2026-03-02', extra: 1 }).ok).toBe(false);
    expect(validateCell(d, { end: '2026-03-02' }).ok).toBe(false);
    expect(validateCell(d, { start: '2026-03-01T25:00' }).ok).toBe(false);
    expect(validateCell(d, 12).ok).toBe(false);
  });

  it('select and multiSelect need existing option ids', () => {
    expect(validateCell(sel, 'opt11111')).toEqual({ ok: true, value: 'opt11111' });
    expect(validateCell(sel, 'nope').ok).toBe(false);
    expect(validateCell(sel, ['opt11111']).ok).toBe(false);
    expect(validateCell(multi, ['opt11111', 'opt22222', 'opt11111'])).toEqual({
      ok: true,
      value: ['opt11111', 'opt22222'],
    });
    expect(validateCell(multi, ['opt11111', 'nope']).ok).toBe(false);
    expect(validateCell(multi, 'opt11111').ok).toBe(false);
  });

  it('url, email, phone', () => {
    expect(validateCell(prop('url'), 'https://a.test/x').ok).toBe(true);
    expect(validateCell(prop('url'), 'two words').ok).toBe(false);
    expect(validateCell(prop('email'), 'a@b.co').ok).toBe(true);
    expect(validateCell(prop('email'), 'nope').ok).toBe(false);
    expect(validateCell(prop('phone'), '+1 (555) 010-2000').ok).toBe(true);
    expect(validateCell(prop('phone'), 'call me').ok).toBe(false);
  });

  it('page', () => {
    const id = '0194d7f2-aaaa-7bbb-8ccc-0123456789ab';
    expect(validateCell(prop('page'), { pageId: id })).toEqual({ ok: true, value: { pageId: id } });
    expect(validateCell(prop('page'), { pageId: 'x' }).ok).toBe(false);
    expect(validateCell(prop('page'), { pageId: id, more: 1 }).ok).toBe(false);
  });
});

describe('normalizeTypeOptions', () => {
  it('fills defaults', () => {
    expect(normalizeTypeOptions('number', undefined)).toEqual({ ok: true, value: { format: 'plain' } });
    expect(normalizeTypeOptions('date', {})).toEqual({ ok: true, value: { includeTime: false } });
    expect(normalizeTypeOptions('text', { junk: 1 })).toEqual({ ok: true, value: {} });
    expect(normalizeTypeOptions('number', { format: 'hex' }).ok).toBe(false);
  });

  it('select options: with ids, without ids, missing colors', () => {
    const r = normalizeTypeOptions('select', {
      options: [{ id: 'keep1234', name: 'One', color: 'green' }, { name: 'Two' }, { name: 'Three', color: 'pink' }],
    });
    expect(r.ok).toBe(true);
    const o = (r.value as any).options;
    expect(o[0]).toEqual({ id: 'keep1234', name: 'One', color: 'green' });
    expect(o[1].id).toMatch(/^[a-z0-9]{8}$/);
    expect(o[1].color).toBe('red'); // rotation by position
    expect(o[2]).toEqual({ id: expect.stringMatching(/^[a-z0-9]{8}$/), name: 'Three', color: 'pink' });
    expect(new Set(o.map((x: any) => x.id)).size).toBe(3);
  });

  it('rejects duplicate names (case and spacing), bad ids, bad colors', () => {
    expect(normalizeTypeOptions('select', { options: [{ name: 'A' }, { name: ' a ' }] }).ok).toBe(false);
    expect(normalizeTypeOptions('select', { options: [{ id: 'BAD!', name: 'A' }] }).ok).toBe(false);
    expect(normalizeTypeOptions('multiSelect', { options: [{ id: 'abcdef', name: 'A' }, { id: 'abcdef', name: 'B' }] }).ok).toBe(false);
    expect(normalizeTypeOptions('select', { options: [{ name: 'A', color: 'mauve' }] }).ok).toBe(false);
    expect(normalizeTypeOptions('select', { options: [{ name: '' }] }).ok).toBe(false);
    expect(normalizeTypeOptions('select', { options: 'x' }).ok).toBe(false);
  });
});

describe('a column of an unknown type', () => {
  it('rejects writes with a clear reason instead of throwing', () => {
    const odd = { id: 'odd00001', name: 'Odd', type: 'text', typeOptions: {}, readOnly: true } as PropertyLike;
    expect(validateCell(odd, 'x')).toEqual({ ok: false, reason: 'this column cannot be edited here' });
    expect(validateCell(odd, null).ok).toBe(false);
  });
});
