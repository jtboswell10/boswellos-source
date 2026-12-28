// BoswellOS databases (AGPL-3.0). Service rules checked with fakes.
import { BadRequestException, ConflictException } from '@nestjs/common';
import { TablesService } from './tables.service';

const PAGE = { id: 'pg', spaceId: 'sp', workspaceId: 'ws', isBase: true };
const CTX: any = { user: { id: 'u1' }, workspace: { id: 'ws' }, canWrite: true };

function make(over: any = {}) {
  const calls: string[] = [];
  const opts = [
    { id: 'aaaaaaaa', name: 'Red', color: 'red' },
    { id: 'bbbbbbbb', name: 'Blue', color: 'blue' },
  ];
  const props = over.props ?? [
    { id: 'name0001', pageId: 'pg', name: 'Name', type: 'text', position: 'a0', isPrimary: true, typeOptions: {} },
    { id: 'sel00001', pageId: 'pg', name: 'S', type: 'select', position: 'a1', isPrimary: false, typeOptions: { options: opts } },
    { id: 'pag00001', pageId: 'pg', name: 'L', type: 'page', position: 'a2', isPrimary: false, typeOptions: {} },
  ];
  const repo: any = {
    db: { transaction: () => ({ execute: (cb: any) => cb({}) }) },
    lockPage: async () => calls.push('lock'),
    properties: async () => {
      calls.push('properties');
      return props;
    },
    countOptionUse: async () => over.affected ?? 0,
    removeOptionIds: async () => calls.push('removeOptionIds'),
    updateProperty: async (_t: any, _p: any, _i: any, patch: any) => {
      calls.push('updateProperty');
      repo.patch = patch;
    },
    bumpSchema: async () => {},
    aliveRowIds: async (_t: any, _p: any, ids: string[]) => new Set(ids),
    updateRows: async () => calls.push('updateRows'),
    insertRows: async () => ['r1'],
    lastRowPosition: async () => null,
    touchPage: async () => {},
    rowsByIds: async () => [],
    existingPageIds: async () => new Set(),
    pagesLinkedElsewhere: async () => new Map(),
  };
  const permission: any = { filterAccessiblePageIds: jest.fn(async (o: any) => over.readable ?? o.pageIds) };
  const spaceMembers: any = { getUserSpaceIds: async () => over.mySpaces ?? ['sp'] };
  const pageRepo: any = { findManyByIds: async () => over.pages ?? [] };
  const svc: any = new TablesService(repo, pageRepo, null as any, null as any, null as any, spaceMembers, permission);
  svc.loadPage = async () => PAGE;
  return { svc, repo, calls, permission };
}

const sel = (options: any[], extra: any = {}) => ({ pageId: 'pg', propertyId: 'sel00001', typeOptions: { options }, ...extra });

describe('select option edits (properties/update)', () => {
  it('an option sent without an id reuses the id of the same name, ignoring case and spaces', async () => {
    const { svc, repo } = make();
    await svc.propertyUpdate(CTX, sel([{ name: ' red ' }, { name: 'BLUE', color: 'teal' }, { name: 'Green' }]));
    const o = repo.patch.typeOptions.options;
    expect(o[0].id).toBe('aaaaaaaa');
    expect(o[1].id).toBe('bbbbbbbb');
    expect(o[2].id).toMatch(/^[a-z0-9]{8}$/);
    expect(['aaaaaaaa', 'bbbbbbbb']).not.toContain(o[2].id);
  });

  it('removing an option that cells use is refused with 409 and lost, and nothing changes', async () => {
    const { svc, calls } = make({ affected: 4 });
    const err: any = await svc.propertyUpdate(CTX, sel([{ id: 'aaaaaaaa', name: 'Red' }])).catch((e: any) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse().lost).toBe(4);
    expect(err.getResponse().message).toMatch(/trash/);
    expect(calls).not.toContain('removeOptionIds');
    expect(calls).not.toContain('updateProperty');
  });

  it('with force it clears them and reports lost', async () => {
    const { svc, calls } = make({ affected: 4 });
    const r = await svc.propertyUpdate(CTX, sel([{ id: 'aaaaaaaa', name: 'Red' }], { force: true }));
    expect(r.lost).toBe(4);
    expect(calls).toContain('removeOptionIds');
  });

  it('removing an unused option, or only renaming, needs no force', async () => {
    const { svc } = make({ affected: 0 });
    const r = await svc.propertyUpdate(CTX, sel([{ id: 'aaaaaaaa', name: 'Crimson' }]));
    expect(r.lost).toBe(0);
  });
});

describe('row writes validate under the lock', () => {
  it('rowsCreate and rowsUpdate take the lock before reading the columns', async () => {
    const a = make();
    await a.svc.rowsCreate(CTX, { pageId: 'pg', rows: [{ cells: { name0001: 'x' } }] });
    expect(a.calls.slice(0, 2)).toEqual(['lock', 'properties']);
    const b = make();
    await b.svc.rowsUpdate(CTX, {
      pageId: 'pg',
      updates: [{ rowId: '0194d7f2-aaaa-7bbb-8ccc-0123456789ab', cells: { name0001: 'y' } }],
    });
    expect(b.calls.slice(0, 2)).toEqual(['lock', 'properties']);
    expect(b.calls).toContain('updateRows');
  });

  it('a column the request names that is gone (soft deleted) is refused, not written', async () => {
    const { svc, calls } = make();
    await expect(
      svc.rowsUpdate(CTX, { pageId: 'pg', updates: [{ rowId: '0194d7f2-aaaa-7bbb-8ccc-0123456789ab', cells: { gone0000: 'z' } }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).not.toContain('updateRows');
  });

  it('a column of an unknown type cannot be written', async () => {
    const { svc } = make({
      props: [
        { id: 'name0001', pageId: 'pg', name: 'Name', type: 'text', position: 'a0', isPrimary: true, typeOptions: {} },
        { id: 'odd00001', pageId: 'pg', name: 'Odd', type: 'rollup', position: 'a1', isPrimary: false, typeOptions: {} },
      ],
    });
    await expect(svc.rowsCreate(CTX, { pageId: 'pg', rows: [{ cells: { odd00001: 'x' } }] })).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.asLike([{ id: 'o', name: 'o', type: 'rollup', typeOptions: { a: 1 } }])[0]).toMatchObject({ type: 'text', readOnly: true, typeOptions: {} });
  });
});

describe('rows leaving the server', () => {
  const row = (id: string, rowPageId: string | null, cells: any) => ({
    id, pageId: 'pg', cells, position: 'a0', createdAt: '', updatedAt: '',
    rowPage: rowPageId ? { id: rowPageId, slugId: 's', title: 'Secret title', icon: null } : null,
  });

  it('drops cells of columns that are not live, keeps the rest', async () => {
    const { svc } = make();
    const out = await svc.present(CTX, PAGE, [row('r1', null, { name0001: 'a', gone0000: 'old' })], new Set(['name0001']));
    expect(out[0].cells).toEqual({ name0001: 'a' });
  });

  it('hides row pages the caller may not read, with one permission query for the request', async () => {
    const { svc, permission } = make({ readable: ['p1'] });
    const out = await svc.present(
      CTX, PAGE,
      [row('r1', 'p1', {}), row('r2', 'p2', {}), row('r3', 'p2', {}), row('r4', null, {})],
      new Set(),
    );
    expect(out.map((r: any) => r.rowPage?.id ?? null)).toEqual(['p1', null, null, null]);
    expect(JSON.stringify(out)).not.toContain('Secret title'.repeat(2));
    expect(permission.filterAccessiblePageIds).toHaveBeenCalledTimes(1);
    expect(permission.filterAccessiblePageIds.mock.calls[0][0]).toMatchObject({ pageIds: ['p1', 'p2'], userId: 'u1', spaceId: 'sp' });
  });

  it('makes no permission query when no row has a page', async () => {
    const { svc, permission } = make();
    await svc.present(CTX, PAGE, [row('r1', null, {})], new Set());
    expect(permission.filterAccessiblePageIds).not.toHaveBeenCalled();
  });
});

describe('page cells need a readable live page', () => {
  const P = '0194d7f2-aaaa-7bbb-8ccc-0123456789ab';
  const props: any = [{ id: 'pag00001', name: 'L', type: 'page', typeOptions: {} }];
  const rows = [{ index: 0, cells: { pag00001: { pageId: P } } }];

  it('accepts a page in another space the caller can read', async () => {
    const { svc } = make({ pages: [{ id: P, spaceId: 'other' }], mySpaces: ['sp', 'other'] });
    await expect(svc.checkPageCells({}, CTX, props, rows)).resolves.toBeUndefined();
  });

  it('refuses a page in a space the caller is not in, a restricted page, a trashed page and a missing one', async () => {
    const a = make({ pages: [{ id: P, spaceId: 'other' }], mySpaces: ['sp'] });
    await expect(a.svc.checkPageCells({}, CTX, props, rows)).rejects.toBeInstanceOf(BadRequestException);
    const b = make({ pages: [{ id: P, spaceId: 'sp' }], readable: [] });
    await expect(b.svc.checkPageCells({}, CTX, props, rows)).rejects.toBeInstanceOf(BadRequestException);
    const c = make({ pages: [{ id: P, spaceId: 'sp', deletedAt: new Date() }] });
    await expect(c.svc.checkPageCells({}, CTX, props, rows)).rejects.toBeInstanceOf(BadRequestException);
    const d = make({ pages: [] });
    await expect(d.svc.checkPageCells({}, CTX, props, rows)).rejects.toBeInstanceOf(BadRequestException);
  });
});
