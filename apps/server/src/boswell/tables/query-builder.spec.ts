// BoswellOS databases (AGPL-3.0).
import { BadRequestException } from '@nestjs/common';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler, RawBuilder } from 'kysely';
import {
  buildFilterSql,
  buildOrderBy,
  buildSearchSql,
  normalizeSearch,
  sanitizeFilter,
  sanitizeSorts,
} from './query-builder';
import { OPERATORS } from './column-types';
import { sanitizeViewConfig } from './view-config';
import { PropertyLike } from './tables.types';

const db = new Kysely<any>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (d) => new PostgresIntrospector(d),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});
const compile = (q: RawBuilder<unknown>) => q.compile(db);

const options = [
  { id: 'aaaaaaaa', name: 'Red', color: 'red' },
  { id: 'bbbbbbbb', name: 'Blue', color: 'blue' },
];
const props: PropertyLike[] = [
  { id: 'name0001', name: 'Name', type: 'text', typeOptions: {} },
  { id: 'num00001', name: 'Amount', type: 'number', typeOptions: {} },
  { id: 'chk00001', name: 'Done', type: 'checkbox', typeOptions: {} },
  { id: 'dat00001', name: 'Due', type: 'date', typeOptions: {} },
  { id: 'sel00001', name: 'Status', type: 'select', typeOptions: { options } },
  { id: 'mul00001', name: 'Tags', type: 'multiSelect', typeOptions: { options } },
  { id: 'url00001', name: 'Site', type: 'url', typeOptions: {} },
  { id: 'pag00001', name: 'Link', type: 'page', typeOptions: {} },
];
const byType = (t: string) => props.find((p) => p.type === t)!;

function filterFor(propertyId: string, operator: string, value?: unknown) {
  const g = sanitizeFilter({ op: 'and', conditions: [{ propertyId, operator, value }] }, props, false);
  return compile(buildFilterSql(g, props)!);
}

const VALUES: Record<string, unknown> = {
  text: 'Mix',
  url: 'Mix',
  number: 5,
  date: '2026-03-04',
  select: 'aaaaaaaa',
  multiSelect: 'aaaaaaaa',
};

describe('filter builder', () => {
  it('builds parameterised SQL for every operator of every type', () => {
    let count = 0;
    for (const p of props) {
      for (const op of OPERATORS[p.type]) {
        let value: unknown = VALUES[p.type];
        if (op === 'anyOf' || op === 'noneOf') value = ['aaaaaaaa', 'bbbbbbbb'];
        const c = filterFor(p.id, op, value);
        count++;
        // property id and value are never in the SQL text
        expect(c.sql).not.toContain(p.id);
        expect(c.sql).not.toContain('Mix');
        expect(c.sql).not.toContain('2026-03-04');
        expect(c.sql).not.toContain('aaaaaaaa');
        expect(c.parameters).toContain(p.id);
        expect(c.sql).toMatch(/\$1/);
      }
    }
    expect(count).toBeGreaterThan(40);
  });

  it('text operators are case-insensitive and avoid LIKE', () => {
    const c = filterFor('name0001', 'contains', 'MiX');
    expect(c.sql).toContain('strpos(lower(');
    expect(c.sql).not.toMatch(/like/i);
    expect(filterFor('name0001', 'startsWith', 'a').sql).toContain('starts_with(');
    expect(filterFor('name0001', 'isEmpty').sql).toContain('is null');
  });

  it('empty anyOf matches nothing, empty noneOf matches everything', () => {
    expect(filterFor('sel00001', 'anyOf', []).sql).toBe('(false)');
    expect(filterFor('sel00001', 'noneOf', []).sql).toBe('(true)');
    expect(filterFor('mul00001', 'anyOf', []).sql).toBe('(false)');
  });

  it('nests and/or groups', () => {
    const g = sanitizeFilter(
      {
        op: 'or',
        conditions: [
          { propertyId: 'num00001', operator: 'gt', value: 1 },
          { op: 'and', conditions: [{ propertyId: 'chk00001', operator: 'isChecked' }, { propertyId: 'name0001', operator: 'isNotEmpty' }] },
        ],
      },
      props,
      false,
    );
    const c = compile(buildFilterSql(g, props)!);
    expect(c.sql).toContain(' or ');
    expect(c.sql).toContain(' and ');
  });

  it('empty group filters nothing', () => {
    expect(buildFilterSql(sanitizeFilter({ op: 'and', conditions: [] }, props, false), props)).toBeNull();
    expect(buildFilterSql(null, props)).toBeNull();
  });

  it('hostile property ids are refused, never spliced into SQL', () => {
    for (const bad of [`x'); drop table pages; --`, 'name0001"', '../../etc', '', 'NAME0001', 'a'.repeat(5000)]) {
      expect(() => sanitizeFilter({ op: 'and', conditions: [{ propertyId: bad, operator: 'isEmpty' }] }, props, false)).toThrow(BadRequestException);
    }
    // lenient mode (saved views) drops them instead
    expect(sanitizeFilter({ op: 'and', conditions: [{ propertyId: `x'); drop`, operator: 'isEmpty' }] }, props, true)).toEqual({ op: 'and', conditions: [] });
  });

  it('hostile values stay parameters', () => {
    const evil = `'); drop table pages; --`;
    const c = filterFor('name0001', 'contains', evil);
    expect(c.sql).not.toContain('drop');
    expect(c.parameters).toContain(evil);
    const d = filterFor('name0001', 'is', `%_\\`);
    expect(d.parameters).toContain('%_\\');
  });

  it('rejects wrong operators, wrong values and over-limit filters', () => {
    const bad = (cond: any) => () => sanitizeFilter({ op: 'and', conditions: [cond] }, props, false);
    expect(bad({ propertyId: 'num00001', operator: 'contains', value: '1' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'num00001', operator: 'gt', value: 'abc' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'dat00001', operator: 'is', value: '03/04/2026' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'dat00001', operator: 'is', value: '2026-02-30' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'name0001', operator: 'is' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'sel00001', operator: 'anyOf', value: 'aaaaaaaa' })).toThrow(BadRequestException);
    expect(bad({ propertyId: 'pag00001', operator: 'is', value: 'x' })).toThrow(BadRequestException);
    const many = { op: 'and', conditions: Array.from({ length: 31 }, () => ({ propertyId: 'name0001', operator: 'isEmpty' })) };
    expect(() => sanitizeFilter(many, props, false)).toThrow(BadRequestException);
    const ok30 = { op: 'and', conditions: Array.from({ length: 30 }, () => ({ propertyId: 'name0001', operator: 'isEmpty' })) };
    expect(() => sanitizeFilter(ok30, props, false)).not.toThrow();
    const deep = { op: 'and', conditions: [{ op: 'and', conditions: [{ op: 'and', conditions: [] }] }] };
    expect(() => sanitizeFilter(deep, props, false)).toThrow(BadRequestException);
    expect(() => sanitizeFilter({ op: 'xor', conditions: [] }, props, false)).toThrow(BadRequestException);
    expect(() => sanitizeFilter('nope', props, false)).toThrow(BadRequestException);
  });

  it('accepts a numeric string for number filters', () => {
    const g = sanitizeFilter({ op: 'and', conditions: [{ propertyId: 'num00001', operator: 'eq', value: '12.5' }] }, props, false);
    expect((g!.conditions[0] as any).value).toBe(12.5);
  });
});

describe('sorts', () => {
  it('builds empties-last order by for every type and the system columns', () => {
    for (const p of props) {
      const [o] = buildOrderBy([{ propertyId: p.id, direction: 'desc' }], props);
      const c = compile(o);
      expect(c.sql).toContain('desc nulls last');
      expect(c.sql).not.toContain(p.id);
    }
    expect(compile(buildOrderBy([{ propertyId: 'createdAt', direction: 'asc' }], props)[0]).sql).toBe('r.created_at asc');
    expect(compile(buildOrderBy([{ propertyId: 'updatedAt', direction: 'desc' }], props)[0]).sql).toBe('r.updated_at desc');
  });

  it('select sorts by option order with bound ids', () => {
    const c = compile(buildOrderBy([{ propertyId: 'sel00001', direction: 'asc' }], props)[0]);
    expect(c.sql).toContain('case');
    expect(c.parameters).toEqual(expect.arrayContaining(['sel00001', 'aaaaaaaa', 'bbbbbbbb']));
  });

  it('validates: max 3, known columns, direction', () => {
    const s = (p: string, d = 'asc') => ({ propertyId: p, direction: d });
    expect(() => sanitizeSorts([s('name0001'), s('num00001'), s('chk00001'), s('dat00001')], props, false)).toThrow(BadRequestException);
    expect(() => sanitizeSorts([s('nope')], props, false)).toThrow(BadRequestException);
    expect(() => sanitizeSorts([s('name0001', 'sideways')], props, false)).toThrow(BadRequestException);
    expect(() => sanitizeSorts({}, props, false)).toThrow(BadRequestException);
    expect(sanitizeSorts([s('nope'), s('name0001')], props, true)).toEqual([s('name0001')]);
    expect(sanitizeSorts([s('name0001'), s('name0001', 'desc')], props, false)).toHaveLength(1);
    expect(sanitizeSorts(undefined, props, false)).toEqual([]);
  });
});

describe('search', () => {
  it('matches text-like cells and select option names, parameterised', () => {
    const c = compile(buildSearchSql('red', props)!);
    expect(c.sql).toContain('strpos(lower(');
    expect(c.sql).toContain('jsonb_exists_any');
    expect(c.parameters).toEqual(expect.arrayContaining(['red', 'name0001', 'aaaaaaaa']));
    expect(c.parameters).not.toContain('bbbbbbbb');
    expect(c.sql).not.toContain('red');
  });

  it('with nothing searchable matches nothing; blank search is no search', () => {
    expect(compile(buildSearchSql('x', [byType('number')])!).sql).toBe('false');
    expect(buildSearchSql(null, props)).toBeNull();
    expect(normalizeSearch('   ')).toBeNull();
    expect(normalizeSearch(' hi ')).toBe('hi');
    expect(() => normalizeSearch('x'.repeat(201))).toThrow(BadRequestException);
    expect(() => normalizeSearch(5 as any)).toThrow(BadRequestException);
  });

  it('hostile search text stays a parameter', () => {
    const evil = `'; delete from base_rows; --`;
    const c = compile(buildSearchSql(evil, props)!);
    expect(c.sql).not.toContain('delete');
    expect(c.parameters).toContain(evil);
  });
});

describe('view config', () => {
  it('drops unknown keys and checks the rest', () => {
    const c = sanitizeViewConfig(
      { filter: { op: 'and', conditions: [{ propertyId: 'name0001', operator: 'isEmpty' }] }, sorts: [{ propertyId: 'name0001', direction: 'asc' }], hidden: ['num00001'], widths: { name0001: 200.4 }, wrap: true, evil: 1 },
      props,
    );
    expect(c).toEqual({
      filter: { op: 'and', conditions: [{ propertyId: 'name0001', operator: 'isEmpty' }] },
      sorts: [{ propertyId: 'name0001', direction: 'asc' }],
      hidden: ['num00001'],
      widths: { name0001: 200 },
      wrap: true,
    });
    expect(sanitizeViewConfig(undefined, props)).toEqual({});
    expect(() => sanitizeViewConfig({ widths: { name0001: 5 } }, props)).toThrow(BadRequestException);
    expect(() => sanitizeViewConfig({ hidden: ['BAD ID'] }, props)).toThrow(BadRequestException);
    expect(() => sanitizeViewConfig({ wrap: 'yes' }, props)).toThrow(BadRequestException);
    expect(() => sanitizeViewConfig([], props)).toThrow(BadRequestException);
  });

  it('keeps groupBy only for a live select column', () => {
    const select = props.find((p) => p.type === 'select')!;
    expect(sanitizeViewConfig({ groupBy: select.id }, props)).toEqual({ groupBy: select.id });
    for (const groupBy of ['name0001', 'gone0001', null, 5, "x'; --"]) {
      expect(sanitizeViewConfig({ groupBy }, props)).toEqual({});
    }
  });
});

describe('review fixes', () => {
  it('a lone condition is wrapped in an and-group, not ignored', () => {
    const g = sanitizeFilter({ propertyId: 'num00001', operator: 'gt', value: 3 }, props, false);
    expect(g).toEqual({ op: 'and', conditions: [{ propertyId: 'num00001', operator: 'gt', value: 3 }] });
    expect(buildFilterSql(g, props)).not.toBeNull();
    expect(() => sanitizeFilter({ foo: 1 }, props, false)).toThrow(BadRequestException);
    expect(() => sanitizeFilter([], props, false)).toThrow(BadRequestException);
    expect(() => sanitizeFilter({ propertyId: 'nope', operator: 'isEmpty' }, props, false)).toThrow(BadRequestException);
    // same on a view config write
    expect(sanitizeViewConfig({ filter: { propertyId: 'name0001', operator: 'isEmpty' } }, props).filter).toEqual({
      op: 'and',
      conditions: [{ propertyId: 'name0001', operator: 'isEmpty' }],
    });
    expect(() => sanitizeViewConfig({ filter: { bogus: true } }, props)).toThrow(BadRequestException);
  });

  it('search has a cheap row-text pre-filter, still parameterised, and keeps the per-column test', () => {
    const c = compile(buildSearchSql('Zebra', props)!);
    expect(c.sql).toContain('strpos(lower(r.cells::text)');
    expect(c.sql).toContain('strpos(lower((r.cells ->> ');
    expect(c.sql).not.toContain('Zebra');
    expect(c.parameters).toContain('Zebra');
    // terms JSON text would escape skip the pre-filter (it could miss)
    for (const t of ['say "hi"', 'back\\slash', 'tab\there']) {
      expect(compile(buildSearchSql(t, props)!).sql).not.toContain('r.cells::text');
    }
  });
});
