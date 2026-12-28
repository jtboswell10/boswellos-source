// BoswellOS connectors (AGPL-3.0). Who sees which change, paging and "latest".
import { ChangeAccess } from './change-access.service';
import { ChangesQueryService } from './changes-query.service';
import { ChangeValidationError } from './changes.types';

const WS = '00000000-0000-4000-8000-000000000001';
const SP_A = '00000000-0000-4000-8000-0000000000a1'; // member, no restrictions
const SP_B = '00000000-0000-4000-8000-0000000000b1'; // member, has restricted pages
const SP_C = '00000000-0000-4000-8000-0000000000c1'; // not a member
const user = { id: 'u1', workspaceId: WS };

const page = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const change = (seq: number, spaceId: string, pageId: string, kind = 'page.updated') => ({
  seq, at: '2026-12-08T10:00:00.000Z', kind, spaceId, spaceSlug: 'x', pageId, slugId: 's', rowId: null,
  actorId: null, actorName: null, actorIsBot: false, title: 'T', detail: null,
});

/** A fake store that honours the same filters the SQL does. */
function fakeStore(all: any[]) {
  const store: any = {
    list: jest.fn(async (o: any) => {
      let rows = all.filter((c) => o.spaceIds.includes(c.spaceId));
      if (o.space) rows = rows.filter((c) => c.spaceId === o.space || c.spaceSlug === o.space);
      if (o.pageId) rows = rows.filter((c) => c.pageId === o.pageId);
      if (o.kinds?.length) rows = rows.filter((c) => o.kinds.includes(c.kind));
      if (o.afterSeq !== undefined) rows = rows.filter((c) => c.seq > o.afterSeq);
      if (o.beforeSeq !== undefined) rows = rows.filter((c) => c.seq < o.beforeSeq);
      rows = [...rows].sort((a, b) => (o.order === 'asc' ? a.seq - b.seq : b.seq - a.seq));
      return rows.slice(0, o.limit);
    }),
  };
  return store;
}

function access(opts: { spaces: string[]; hidden?: Set<string>; restrictedSpace?: string }) {
  const spaceMembers: any = { getUserSpaceIds: jest.fn(async () => opts.spaces) };
  const perms: any = {
    filterAccessiblePageIds: jest.fn(async (o: any) =>
      o.spaceId === opts.restrictedSpace ? o.pageIds.filter((id: string) => !opts.hidden?.has(id)) : o.pageIds,
    ),
  };
  return { acc: new ChangeAccess(spaceMembers, perms), spaceMembers, perms };
}

describe('the permission filter', () => {
  it('shows only spaces the caller belongs to', async () => {
    const all = [change(1, SP_A, page(1)), change(2, SP_C, page(2)), change(3, SP_A, page(3))];
    const { acc } = access({ spaces: [SP_A] });
    const svc = new ChangesQueryService(fakeStore(all), acc);
    const r = await svc.list(user, { sinceSeq: 0 });
    expect(r.items.map((c) => c.seq)).toEqual([1, 3]);
  });

  it('hides a change to a page the caller cannot open even inside a space they belong to', async () => {
    const secret = page(9);
    const all = [change(1, SP_B, page(1)), change(2, SP_B, secret, 'row.created'), change(3, SP_B, page(3))];
    const { acc, perms } = access({ spaces: [SP_B], restrictedSpace: SP_B, hidden: new Set([secret]) });
    const svc = new ChangesQueryService(fakeStore(all), acc);
    const r = await svc.list(user, { sinceSeq: 0 });
    expect(r.items.map((c) => c.pageId)).toEqual([page(1), page(3)]);
    expect(perms.filterAccessiblePageIds).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', spaceId: SP_B }));
    // the filtered change still moves the cursor, so a bot is not stuck behind it
    expect(r.nextSeq).toBe(3);
  });

  it('a trailing hidden change advances next_seq without being shown', async () => {
    const secret = page(9);
    const all = [change(1, SP_B, page(1)), change(2, SP_B, secret)];
    const { acc } = access({ spaces: [SP_B], restrictedSpace: SP_B, hidden: new Set([secret]) });
    const r = await new ChangesQueryService(fakeStore(all), acc).list(user, { sinceSeq: 0 });
    expect(r.items.map((c) => c.seq)).toEqual([1]);
    expect(r.nextSeq).toBe(2);
    expect(r.more).toBe(false);
  });

  it('a caller with no spaces sees nothing and next_seq stays put', async () => {
    const { acc } = access({ spaces: [] });
    const store = fakeStore([change(1, SP_A, page(1))]);
    const r = await new ChangesQueryService(store, acc).list(user, { sinceSeq: 7 });
    expect(r).toEqual({ items: [], nextSeq: 7, more: false });
    expect(store.list).not.toHaveBeenCalled();
  });

  it('page ids from spaces the caller is not in are never even asked about', async () => {
    const { acc, perms } = access({ spaces: [SP_A] });
    await acc.viewablePageIds('u1', [{ pageId: page(1), spaceId: SP_C }, { pageId: page(2), spaceId: SP_A }], [SP_A]);
    expect(perms.filterAccessiblePageIds).toHaveBeenCalledTimes(1);
    expect(perms.filterAccessiblePageIds.mock.calls[0][0].pageIds).toEqual([page(2)]);
  });

  it('passes the workspace and the caller\'s own spaces to the query', async () => {
    const { acc } = access({ spaces: [SP_A] });
    const store = fakeStore([]);
    await new ChangesQueryService(store, acc).list(user, { sinceSeq: 0, kinds: ['row.created'], space: 'general', pageId: page(1) });
    expect(store.list.mock.calls[0][0]).toMatchObject({ workspaceId: WS, spaceIds: [SP_A], kinds: ['row.created'], space: 'general', pageId: page(1), afterSeq: 0, order: 'asc' });
  });

  it('refuses an unknown kind', async () => {
    const { acc } = access({ spaces: [SP_A] });
    await expect(new ChangesQueryService(fakeStore([]), acc).list(user, { sinceSeq: 0, kinds: ['page.exploded'] })).rejects.toBeInstanceOf(ChangeValidationError);
  });
});

describe('a page that has moved is judged where it is now', () => {
  it('a change whose page now lives in a space the caller cannot see is not returned, whatever space it was made in', async () => {
    // the store joins the live page, so it reports the CURRENT space (SP_C) for page 1
    const all = [change(1, SP_C, page(1)), change(2, SP_A, page(2))];
    const { acc } = access({ spaces: [SP_A] });
    const store = fakeStore(all);
    const r = await new ChangesQueryService(store, acc).list(user, { sinceSeq: 0 });
    expect(r.items.map((c) => c.pageId)).toEqual([page(2)]);
    expect(store.list.mock.calls[0][0].spaceIds).toEqual([SP_A]);
  });

  it('a page moved INTO the caller\'s space shows its older changes too, and restrictions are checked in the current space', async () => {
    const secret = page(5);
    const all = [change(1, SP_B, page(4)), change(2, SP_B, secret)];
    const { acc, perms } = access({ spaces: [SP_B], restrictedSpace: SP_B, hidden: new Set([secret]) });
    const r = await new ChangesQueryService(fakeStore(all), acc).list(user, { sinceSeq: 0 });
    expect(r.items.map((c) => c.pageId)).toEqual([page(4)]);
    expect(perms.filterAccessiblePageIds).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SP_B }));
  });
});

describe('paging', () => {
  const many = Array.from({ length: 10 }, (_, i) => change(i + 1, SP_A, page(i + 1)));

  it('returns up to limit, says more, and next_seq continues exactly after the last one shown', async () => {
    const { acc } = access({ spaces: [SP_A] });
    const svc = new ChangesQueryService(fakeStore(many), acc);
    const first = await svc.list(user, { sinceSeq: 0, limit: 4 });
    expect(first.items.map((c) => c.seq)).toEqual([1, 2, 3, 4]);
    expect(first.more).toBe(true);
    expect(first.nextSeq).toBe(4);
    const second = await svc.list(user, { sinceSeq: first.nextSeq, limit: 4 });
    expect(second.items.map((c) => c.seq)).toEqual([5, 6, 7, 8]);
    const third = await svc.list(user, { sinceSeq: second.nextSeq, limit: 4 });
    expect(third.items.map((c) => c.seq)).toEqual([9, 10]);
    expect(third.more).toBe(false);
    expect(third.nextSeq).toBe(10);
  });

  it('the limit is clamped to 1..200', async () => {
    const { acc } = access({ spaces: [SP_A] });
    const store = fakeStore(many);
    const svc = new ChangesQueryService(store, acc);
    const r = await svc.list(user, { sinceSeq: 0, limit: 0 });
    expect(r.items.length).toBeGreaterThan(0);
    await svc.list(user, { sinceSeq: 0, limit: 5000 });
    expect(store.list.mock.calls.at(-1)[0].limit).toBeLessThanOrEqual(500);
  });

  it('keeps scanning past a run of hidden changes to fill the page', async () => {
    const hidden = new Set<string>();
    const all: any[] = [];
    for (let i = 1; i <= 40; i++) {
      const p = page(i);
      if (i <= 30) hidden.add(p);
      all.push(change(i, SP_B, p));
    }
    const { acc } = access({ spaces: [SP_B], restrictedSpace: SP_B, hidden });
    const r = await new ChangesQueryService(fakeStore(all), acc).list(user, { sinceSeq: 0, limit: 5 });
    expect(r.items.map((c) => c.seq)).toEqual([31, 32, 33, 34, 35]);
    expect(r.more).toBe(true);
  });
});

describe('no since_seq: the latest changes, oldest first', () => {
  it('returns the newest N visible in ascending order and next_seq is the newest seen', async () => {
    const secret = page(8);
    const all = Array.from({ length: 10 }, (_, i) => change(i + 1, SP_B, page(i + 1)));
    const { acc } = access({ spaces: [SP_B], restrictedSpace: SP_B, hidden: new Set([secret]) });
    const r = await new ChangesQueryService(fakeStore(all), acc).list(user, { limit: 3 });
    expect(r.items.map((c) => c.seq)).toEqual([7, 9, 10]);
    expect(r.nextSeq).toBe(10);
    expect(r.more).toBe(false);
  });
});
