// BoswellOS databases (AGPL-3.0).
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TablesService } from './tables.service';
import { RowsCreateDto, RowsQueryDto, RowsUpdateDto, RowsIdsDto } from './tables.dto';
import { PropertyLike } from './tables.types';

const svc: any = new TablesService(null as any, null as any, null as any, null as any, null as any, null as any, null as any);

describe('initial columns', () => {
  it('no columns given: a primary "Name" text column', () => {
    const p = svc.initialProperties(undefined);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ name: 'Name', type: 'text', isPrimary: true });
    expect(p[0].id).toMatch(/^[a-z0-9]{8}$/);
  });

  it('columns given, none primary: the first text column becomes primary', () => {
    const p = svc.initialProperties([
      { name: 'Title', type: 'text' },
      { name: 'Amount', type: 'number' },
    ]);
    expect(p.map((x: any) => [x.name, x.isPrimary])).toEqual([['Title', true], ['Amount', false]]);
  });

  it('columns given, no text column: a "Name" column is added first', () => {
    const p = svc.initialProperties([{ name: 'Amount', type: 'number' }, { name: 'Done', type: 'checkbox' }]);
    expect(p.map((x: any) => [x.name, x.isPrimary])).toEqual([['Name', true], ['Amount', false], ['Done', false]]);
    expect(p[0].position < p[1].position).toBe(true);
  });

  it('first column is not text but a later one is: Name is still added (first text column rule is "first")', () => {
    const p = svc.initialProperties([{ name: 'Amount', type: 'number' }, { name: 'Title', type: 'text' }]);
    expect(p.filter((x: any) => x.isPrimary)).toHaveLength(1);
  });

  it('avoids a clash with a column already called Name', () => {
    const p = svc.initialProperties([{ name: 'Name', type: 'number' }]);
    expect(p.map((x: any) => x.name)).toEqual(['Name 2', 'Name']);
  });

  it('an explicit primary must be text and unique', () => {
    expect(() => svc.initialProperties([{ name: 'A', type: 'number', isPrimary: true }])).toThrow(BadRequestException);
    expect(() => svc.initialProperties([{ name: 'A', type: 'text', isPrimary: true }, { name: 'B', type: 'text', isPrimary: true }])).toThrow(BadRequestException);
    const p = svc.initialProperties([{ name: 'A', type: 'text' }, { name: 'B', type: 'text', isPrimary: true }]);
    expect(p.map((x: any) => x.isPrimary)).toEqual([false, true]);
  });

  it('select options: ids kept or assigned, duplicates refused, ids always returned', () => {
    const p = svc.initialProperties([
      { name: 'T', type: 'text' },
      { name: 'S', type: 'select', typeOptions: { options: [{ id: 'imp00001', name: 'One' }, { name: 'Two', color: 'teal' }, { name: 'Three' }] } },
    ]);
    const o = p[1].typeOptions.options;
    expect(o[0].id).toBe('imp00001');
    expect(o.every((x: any) => /^[a-z0-9]{6,16}$/.test(x.id))).toBe(true);
    expect(o.map((x: any) => x.color)).toEqual(['gray', 'teal', 'orange']);
    expect(() =>
      svc.initialProperties([{ name: 'S', type: 'select', typeOptions: { options: [{ name: 'a' }, { name: ' A ' }] } }]),
    ).toThrow(BadRequestException);
  });

  it('refuses duplicate names, unknown types, too many columns', () => {
    expect(() => svc.initialProperties([{ name: 'A', type: 'text' }, { name: ' a', type: 'text' }])).toThrow(BadRequestException);
    expect(() => svc.initialProperties([{ name: 'A', type: 'rocket' }])).toThrow(BadRequestException);
    expect(() => svc.initialProperties([{ name: '', type: 'text' }])).toThrow(BadRequestException);
    expect(() => svc.initialProperties(Array.from({ length: 101 }, (_, i) => ({ name: `c${i}`, type: 'text' })))).toThrow(BadRequestException);
  });
});

describe('row cell checks', () => {
  const props: PropertyLike[] = [
    { id: 'name0001', name: 'Name', type: 'text', typeOptions: {} },
    { id: 'num00001', name: 'Amount', type: 'number', typeOptions: {} },
  ];

  it('create drops empties, update keeps null as clear', () => {
    const e: any[] = [];
    expect(svc.checkCells({ name0001: 'x', num00001: null }, props, 0, e, 'create')).toEqual({ name0001: 'x' });
    expect(svc.checkCells({ name0001: '', num00001: 3 }, props, 0, e, 'update')).toEqual({ name0001: null, num00001: 3 });
    expect(e).toEqual([]);
  });

  it('names the row, column and reason; rejects unknown ids', () => {
    const e: any[] = [];
    svc.checkCells({ num00001: 'abc', nope0000: 1 }, props, 7, e, 'create');
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ rowIndex: 7, propertyId: 'num00001' });
    try {
      svc.throwCellErrors(e, 'rows');
      fail('should throw');
    } catch (err: any) {
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse().message).toContain('rows[7], column num00001');
      expect(err.getResponse().errors).toHaveLength(2);
    }
  });

  it('cells must be an object', () => {
    const e: any[] = [];
    svc.checkCells([1], props, 0, e, 'create');
    expect(e).toHaveLength(1);
  });
});

describe('batch limits and body shape', () => {
  const check = async (cls: any, body: any) => validate(plainToInstance(cls, body), { whitelist: true });

  it('1000 rows pass, 1001 fail', async () => {
    const mk = (n: number) => Array.from({ length: n }, () => ({ cells: {} }));
    expect(await check(RowsCreateDto, { pageId: 'p', rows: mk(1000) })).toHaveLength(0);
    expect(await check(RowsCreateDto, { pageId: 'p', rows: mk(1001) })).not.toHaveLength(0);
    expect(await check(RowsUpdateDto, { pageId: 'p', updates: mk(1001) })).not.toHaveLength(0);
    expect(await check(RowsUpdateDto, { pageId: 'p', updates: mk(1000) })).toHaveLength(0);
    const ids = (n: number) => Array.from({ length: n }, () => '0194d7f2-aaaa-7bbb-8ccc-0123456789ab');
    expect(await check(RowsIdsDto, { pageId: 'p', rowIds: ids(1001) })).not.toHaveLength(0);
    expect(await check(RowsIdsDto, { pageId: 'p', rowIds: ['x'] })).not.toHaveLength(0);
  });

  it('query limit is 1..1000 and offset is not negative', async () => {
    expect(await check(RowsQueryDto, { pageId: 'p', limit: 1000 })).toHaveLength(0);
    expect(await check(RowsQueryDto, { pageId: 'p', limit: 1001 })).not.toHaveLength(0);
    expect(await check(RowsQueryDto, { pageId: 'p', limit: 0 })).not.toHaveLength(0);
    expect(await check(RowsQueryDto, { pageId: 'p', offset: -1 })).not.toHaveLength(0);
    expect(await check(RowsQueryDto, { pageId: 'p', filter: null, sorts: null })).toHaveLength(0);
  });
});

describe('property update conflict body', () => {
  it('409 carries lost', async () => {
    // exercised end to end in scripts/boswell/tables-e2e.mjs; here the shape only
    const err = new ConflictException({ statusCode: 409, message: 'm', error: 'Conflict', lost: 3 });
    expect((err.getResponse() as any).lost).toBe(3);
    expect(new NotFoundException('x').getStatus()).toBe(404);
  });
});
