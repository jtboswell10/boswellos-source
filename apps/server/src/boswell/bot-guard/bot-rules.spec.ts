import { collectTargetIds, isHardDeleteRequest, normalizeRoutePath } from './bot-rules';

describe('BoswellOS bot rules', () => {
  it('normalizes route paths', () => {
    expect(normalizeRoutePath('/api/pages/delete')).toBe('/pages/delete');
    expect(normalizeRoutePath('/api//Pages/Delete/?x=1')).toBe('/pages/delete');
  });

  it('refuses permanent page and space deletes but allows trash', () => {
    expect(isHardDeleteRequest('/api/pages/delete', { pageId: 'p', permanentlyDelete: true })).toBe(true);
    expect(isHardDeleteRequest('/api/pages/delete', { pageId: 'p', permanentlyDelete: 'true' })).toBe(true);
    expect(isHardDeleteRequest('/api/pages/delete', { pageId: 'p' })).toBe(false);
    expect(isHardDeleteRequest('/api/pages/delete', { pageId: 'p', permanentlyDelete: false })).toBe(false);
    expect(isHardDeleteRequest('/api/spaces/delete', { spaceId: 's', permanentlyDelete: true })).toBe(true);
    expect(isHardDeleteRequest('/api/spaces/delete', { spaceId: 's' })).toBe(false);
  });

  it('refuses routes that always destroy data', () => {
    for (const route of [
      '/api/attachments/delete',
      '/api/comments/delete',
      '/api/groups/delete',
      '/api/workspace/members/delete',
    ]) {
      expect(isHardDeleteRequest(route, {})).toBe(true);
    }
    expect(isHardDeleteRequest('/api/pages/update', {})).toBe(false);
    expect(isHardDeleteRequest('/api/pages/restore', {})).toBe(false);
  });

  it('collects ids from body and result', () => {
    expect(
      collectTargetIds(
        { pageId: 'a', spaceId: 'b', title: 'x', pageIds: ['c', 'd'] },
        { data: { id: 'z' } },
      ),
    ).toEqual({ pageId: 'a', spaceId: 'b', pageIds: ['c', 'd'], resultId: 'z' });
    expect(collectTargetIds(null, undefined)).toEqual({});
  });

  it('records database writes (tables routes)', () => {
    expect(normalizeRoutePath('/api/tables/rows/create')).toBe('/tables/rows/create');
    // none of the tables routes is a permanent delete
    for (const r of ['rows/delete', 'properties/delete', 'rows/restore']) {
      expect(isHardDeleteRequest(`/api/tables/${r}`, { pageId: 'p', permanentlyDelete: true })).toBe(false);
    }
    // body ids, including rows named inside updates
    expect(
      collectTargetIds(
        { pageId: 'p', updates: [{ rowId: 'r1', cells: {} }, { rowId: 'r2' }] },
        { data: { items: [{ id: 'r1' }, { id: 'r2' }] } },
      ),
    ).toEqual({ pageId: 'p', rowIds: ['r1', 'r2'], resultIds: ['r1', 'r2'] });
    expect(collectTargetIds({ pageId: 'p', rowIds: ['a'] }, { items: [] })).toEqual({
      pageId: 'p',
      rowIds: ['a'],
    });
    // tables/create returns { page: { id } }, properties/update returns { property }
    expect(collectTargetIds({ spaceId: 's' }, { data: { page: { id: 'pg' }, rowCount: 0 } })).toEqual({
      spaceId: 's',
      resultId: 'pg',
    });
    expect(collectTargetIds({ propertyId: 'x' }, { property: { id: 'x' }, converted: 3, lost: 0 })).toEqual({
      propertyId: 'x',
      lost: '0',
      resultId: 'x',
    });
  });

  it('refuses bot forced column edits and view deletes, allows the plain ones', () => {
    const u = '/api/tables/properties/update';
    expect(isHardDeleteRequest(u, { pageId: 'p', propertyId: 'x', force: true })).toBe(true);
    expect(isHardDeleteRequest(u, { pageId: 'p', propertyId: 'x', force: 'true' })).toBe(true);
    expect(isHardDeleteRequest(u, { pageId: 'p', propertyId: 'x', force: false })).toBe(false);
    expect(isHardDeleteRequest(u, { pageId: 'p', propertyId: 'x', name: 'n' })).toBe(false);
    expect(isHardDeleteRequest('/api/tables/views/delete', { pageId: 'p', viewId: 'v' })).toBe(true);
    expect(isHardDeleteRequest('/api/tables/views/update', { pageId: 'p', viewId: 'v' })).toBe(false);
    expect(isHardDeleteRequest('/api/tables/rows/delete', { pageId: 'p', rowIds: [] })).toBe(false);
  });

  it('records force and lost for property updates', () => {
    expect(
      collectTargetIds(
        { pageId: 'p', propertyId: 'x', type: 'number', force: true },
        { data: { property: { id: 'x' }, converted: 2, lost: 3 } },
      ),
    ).toEqual({ pageId: 'p', propertyId: 'x', force: 'true', lost: '3', resultId: 'x' });
    expect(collectTargetIds({ pageId: 'p', propertyId: 'x' }, { property: { id: 'x' }, converted: 0, lost: 0 })).toEqual({
      pageId: 'p',
      propertyId: 'x',
      lost: '0',
      resultId: 'x',
    });
  });
});
