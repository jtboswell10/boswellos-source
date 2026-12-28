// BoswellOS connectors (AGPL-3.0).
import {
  attachmentToHit,
  BoswellSearchService,
  buildTsQuery,
  chatSearchResult,
  hitToSearchItem,
  keepAccessible,
  mergeHits,
  pagedKeep,
  MAX_ROUNDS,
  pageToHit,
  rowToHit,
} from './boswell-search.service';
import { fakeDb } from './fake-db';

const USER = { id: 'u1', workspaceId: 'w1' };
const SPACE = '22222222-2222-4222-8222-222222222222';

function setup(opts: {
  attachments?: any[];
  rows?: any[];
  accessible?: string[];
  pageItems?: any[];
  headlines?: any[];
  failRows?: boolean;
} = {}) {
  const { db, seen } = fakeDb((q) => {
    if (/from "attachments" as "a"/.test(q.sql)) return opts.attachments ?? [];
    if (/from "base_rows" as "r"/.test(q.sql)) {
      if (opts.failRows) throw new Error('boom');
      return opts.rows ?? [];
    }
    if (/ts_headline/.test(q.sql)) return opts.headlines ?? [];
    return [];
  });
  const spaceMemberRepo: any = {
    getUserSpaceIdsQuery: jest.fn((userId: string) =>
      db.selectFrom('spaceMembers').select('spaceId').where('userId', '=', userId)),
  };
  const pagePermissionRepo: any = {
    filterAccessiblePageIds: jest.fn(async ({ pageIds }: any) =>
      pageIds.filter((id: string) => (opts.accessible ?? pageIds).includes(id))),
  };
  const searchService: any = {
    searchPage: jest.fn(async () => ({ items: opts.pageItems ?? [] })),
  };
  const svc = new BoswellSearchService(db as any, searchService, spaceMemberRepo, pagePermissionRepo);
  return { svc, seen, spaceMemberRepo, pagePermissionRepo, searchService, db };
}

const att = (over: any = {}) => ({
  id: 'att1', fileName: 'plan.pdf', pageId: 'pg1', updatedAt: '2026-12-01', slugId: 'slugA',
  pageTitle: 'Trip plan', spaceId: SPACE, spaceName: 'Family', spaceSlug: 'family',
  spaceArchivedAt: null, rank: 0.4, inText: true, ...over,
});
const rowRec = (over: any = {}) => ({
  id: 'row1', cells: { c1: 'Ada Quokka', c2: 7 }, databasePageId: 'db1', updatedAt: '2026-12-02',
  databaseSlugId: 'dbslug', databaseTitle: 'People', spaceId: SPACE, rowPageId: null, rowSlugId: null,
  rowTitle: null, spaceName: 'Family', spaceSlug: 'family', spaceArchivedAt: null,
  primaryText: 'Ada Quokka', rank: 0.3, ...over,
});

describe('SQL shape (compiled, not run)', () => {
  it('files: live file on a live page in the right workspace, space-scoped, name or text match', () => {
    const { svc } = setup();
    const { sql, parameters } = svc.attachmentCandidatesQuery('zorb', 'zorb:*', USER, {}, 30).compile();
    expect(sql).toMatch(/"a"\."deleted_at" is null/);
    expect(sql).toMatch(/"p"\."deleted_at" is null/);
    expect(sql).toMatch(/"a"\."type" = \$/);
    expect(sql).toMatch(/"a"\."workspace_id" = \$/);
    expect(sql).toMatch(/a\.tsv @@ to_tsquery\('english', f_unaccent\(\$\d+\)\)/);
    expect(sql).toMatch(/lower\(a\.file_name\) like \$\d+ escape/);
    expect(sql).toMatch(/"p"\."space_id" in \(select/);
    expect(parameters).toContain('file');
    expect(parameters).toContain('w1');
  });
  it('files: a given space adds an equality on top of membership', () => {
    const { svc } = setup();
    const { sql, parameters } = svc.attachmentCandidatesQuery('zorb', 'zorb:*', USER, { spaceId: SPACE }, 30).compile();
    expect(sql).toMatch(/"p"\."space_id" = \$/);
    expect(parameters).toContain(SPACE);
  });
  it('rows: live row on a live database page, own page only when live and in the same space', () => {
    const { svc } = setup();
    const { sql } = svc.rowCandidatesQuery('zorb:*', USER, {}, 30).compile();
    expect(sql).toMatch(/"r"\."deleted_at" is null/);
    expect(sql).toMatch(/"p"\."deleted_at" is null/);
    expect(sql).toMatch(/left join "pages" as "rp" on "rp"\."id" = "r"\."boswell_page_id" and "rp"\."deleted_at" is null and "rp"\."space_id" = "p"\."space_id"/);
    expect(sql).toMatch(/r\.search_tsv @@ to_tsquery\('english', \$\d+\)/);
    expect(sql).toMatch(/"p"\."space_id" in \(select/);
  });
});

describe('permissions', () => {
  it('keepAccessible drops anything whose page is not open to the person', () => {
    const kept = keepAccessible([{ p: 'a' }, { p: 'b' }], (c) => [c.p], new Set(['a']));
    expect(kept).toEqual([{ p: 'a' }]);
  });

  it('a file on a restricted page is dropped; the open one stays; headline only for kept files', async () => {
    const { svc, pagePermissionRepo, seen } = setup({
      attachments: [att({ id: 'attA', pageId: 'open' }), att({ id: 'attB', pageId: 'secret' })],
      accessible: ['open'],
      headlines: [{ id: 'attA', hl: 'the <b>zorblax</b>\nplan' }],
    });
    const hits = await svc.extraHits('zorblax', USER, { kinds: ['attachment'] });
    expect(hits.map((h) => h.attachmentId)).toEqual(['attA']);
    expect(hits[0].snippet).toBe('In file on "Trip plan": the <b>zorblax</b> plan');
    expect(pagePermissionRepo.filterAccessiblePageIds).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', pageIds: ['open', 'secret'] }),
    );
    const headline = seen.find((q) => /ts_headline/.test(q.sql))!;
    expect(headline.parameters).toContainEqual(['attA']);
  });

  it('a row inherits its database page: restricted database means no row', async () => {
    const { svc } = setup({
      rows: [rowRec({ id: 'r1', databasePageId: 'dbOpen' }), rowRec({ id: 'r2', databasePageId: 'dbSecret' })],
      accessible: ['dbOpen'],
    });
    const hits = await svc.extraHits('ada', USER, { kinds: ['row'] });
    expect(hits.map((h) => h.rowId)).toEqual(['r1']);
  });

  it('a row with its own live page opens it, but only if that page is open to the person', async () => {
    const own = rowRec({ databasePageId: 'db1', rowPageId: 'rp1', rowSlugId: 'rslug', rowTitle: 'Ada page' });
    const open = await setup({ rows: [own], accessible: ['db1', 'rp1'] }).svc.extraHits('ada', USER, { kinds: ['row'] });
    expect(open[0]).toMatchObject({ pageId: 'rp1', slugId: 'rslug', databasePageId: 'db1', title: 'Ada page' });
    const closed = await setup({ rows: [own], accessible: ['db1'] }).svc.extraHits('ada', USER, { kinds: ['row'] });
    expect(closed[0]).toMatchObject({ pageId: 'db1', slugId: 'dbslug', databasePageId: 'db1' });
  });

  it('space membership: the member query is built for this person and archived spaces are left out', async () => {
    const { svc, spaceMemberRepo } = setup({ attachments: [att()] });
    await svc.extraHits('zorblax', USER, {});
    expect(spaceMemberRepo.getUserSpaceIdsQuery).toHaveBeenCalledWith('u1', { excludeArchived: true, keepArchivedSpaceId: undefined });
    await svc.extraHits('zorblax', USER, { spaceId: SPACE });
    expect(spaceMemberRepo.getUserSpaceIdsQuery).toHaveBeenLastCalledWith('u1', { excludeArchived: false, keepArchivedSpaceId: SPACE });
  });

  it('a failing query gives no hits and no throw; empty query runs nothing', async () => {
    const { svc, seen } = setup({ failRows: true, attachments: [att()] });
    expect(await svc.extraHits('zorblax', USER, {})).toEqual([]);
    seen.length = 0;
    expect(await svc.extraHits('   ', USER, {})).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});

describe('search() unified', () => {
  it('merges pages, files and rows by rank and honours the limit', async () => {
    const { svc } = setup({
      pageItems: [{ id: 'p1', slugId: 's1', title: 'Page one', highlight: 'x <b>zorblax</b>', rank: 0.9, space: { id: SPACE, name: 'Family', slug: 'family' } }],
      attachments: [att({ rank: 0.5 })],
      rows: [rowRec({ rank: 0.2 })],
      headlines: [{ id: 'att1', hl: 'a <b>zorblax</b>' }],
    });
    const hits = await svc.search('zorblax', USER, { limit: 10 });
    expect(hits.map((h) => h.kind)).toEqual(['page', 'attachment', 'row']);
    expect((await svc.search('zorblax', USER, { limit: 2 })).map((h) => h.kind)).toEqual(['page', 'attachment']);
  });

  it('falls back to a title search for pages when the body search finds none', async () => {
    const { svc, searchService } = setup();
    await svc.search('zorblax', USER, { kinds: ['page'] });
    expect(searchService.searchPage).toHaveBeenCalledTimes(2);
    expect(searchService.searchPage.mock.calls[1][0]).toMatchObject({ titleOnly: true });
    expect(searchService.searchPage.mock.calls[0][1]).toEqual({ userId: 'u1', workspaceId: 'w1' });
  });

  it('kinds limits what is searched', async () => {
    const { svc, seen } = setup();
    await svc.search('zorblax', USER, { kinds: ['row'] });
    expect(seen.some((q) => /"attachments"/.test(q.sql))).toBe(false);
    expect(seen.some((q) => /"base_rows"/.test(q.sql))).toBe(true);
  });
});

describe('shaping', () => {
  it('buildTsQuery makes a prefix query and survives junk', () => {
    expect(buildTsQuery('zorblax gadget')).toMatch(/zorblax/);
    expect(buildTsQuery('')).toBe('');
    expect(() => buildTsQuery('!!! & | ( ')).not.toThrow();
  });

  it('page hit keeps the page highlight and space', () => {
    const h = pageToHit({ id: 'p1', slugId: 's', title: '', highlight: 'a <b>b</b>', rank: 1, space: { id: 'sp', name: 'N', slug: 'n' } });
    expect(h).toMatchObject({ kind: 'page', pageId: 'p1', title: 'Untitled', snippet: 'a <b>b</b>', spaceId: 'sp' });
  });

  it('a file hit with only a name match still says where it was found', () => {
    const h = attachmentToHit(att({ inText: false, pageTitle: 'A <i>page</i>' }), '');
    expect(h.snippet).toBe('In file on "A &lt;i&gt;page&lt;/i&gt;": matches the file name');
    expect(h).toMatchObject({ kind: 'attachment', attachmentId: 'att1', fileName: 'plan.pdf', title: 'plan.pdf', pageId: 'pg1' });
  });

  it('a row hit is titled by its primary cell and quotes the matching cell text', () => {
    const h = rowToHit(rowRec({ cells: { c1: 'Ada Quokka', c2: 'likes zorblax gadgets' } }), 'zorblax', new Set(['db1']));
    expect(h).toMatchObject({ kind: 'row', title: 'Ada Quokka', rowId: 'row1', databasePageId: 'db1', pageId: 'db1' });
    expect(h.snippet).toMatch(/^Row in "People": .*<b>zorblax<\/b>/);
    expect(rowToHit(rowRec({ rowTitle: null, primaryText: null }), 'ada', new Set(['db1'])).title).toBe('Untitled row');
  });

  it('mergeHits is stable for equal ranks', () => {
    const mk = (t: string, rank: number) => ({ kind: 'page', pageId: t, slugId: t, spaceId: '', title: t, snippet: '', rank }) as any;
    expect(mergeHits([mk('a', 1), mk('b', 1), mk('c', 2)], 5).map((h) => h.title)).toEqual(['c', 'a', 'b']);
  });

  it('the search box item has a unique id per hit and the fields the client reads', () => {
    const f = hitToSearchItem(attachmentToHit(att(), 'x <b>y</b>'));
    expect(f).toMatchObject({ id: 'attachment:att1', pageId: 'pg1', slugId: 'slugA', title: 'plan.pdf', kind: 'attachment', matchedText: [], space: { slug: 'family', name: 'Family' } });
    expect(f.highlight).toMatch(/^In file on "Trip plan"/);
    const r = hitToSearchItem(rowToHit(rowRec(), 'ada', new Set(['db1'])));
    expect(r.id).toBe('row:row1');
    expect(hitToSearchItem(pageToHit({ id: 'p1', slugId: 's', title: 'T' })).id).toBe('p1');
  });

  it('the chat result strips markup and carries the new fields', () => {
    const hits = [
      attachmentToHit(att(), 'x <b>y</b>'),
      rowToHit(rowRec(), 'ada', new Set(['db1'])),
      pageToHit({ id: 'p1', slugId: 's', title: 'T', highlight: 'a <b>b</b>', space: { id: 'sp', name: 'Fam', slug: 'f' } }),
    ];
    const res = chatSearchResult('q', hits);
    const body = JSON.parse(res.content).results;
    expect(body[0]).toMatchObject({ kind: 'attachment', attachmentId: 'att1', fileName: 'plan.pdf', pageId: 'pg1' });
    expect(body[0].snippet).not.toMatch(/<b>/);
    expect(body[1]).toMatchObject({ kind: 'row', rowId: 'row1', databasePageId: 'db1' });
    expect(body[2]).toMatchObject({ kind: 'page', pageId: 'p1', title: 'T', space: 'Fam', snippet: 'a b' });
    expect(res.summary).toBe('Searched for "q": 3 results');
  });
});

describe('review fixes', () => {
  it('an inaccessible row page lends neither its title nor its link', async () => {
    const own = rowRec({ databasePageId: 'db1', rowPageId: 'rp1', rowSlugId: 'rslug', rowTitle: 'Secret row page title', primaryText: 'Ada Quokka' });
    const hits = await setup({ rows: [own], accessible: ['db1'] }).svc.extraHits('ada', USER, { kinds: ['row'] });
    expect(hits[0]).toMatchObject({ pageId: 'db1', slugId: 'dbslug', title: 'Ada Quokka' });
    expect(JSON.stringify(hits[0])).not.toMatch(/Secret row page title|rslug|rp1/);
  });

  it('rows are matched and cut on live columns only: soft-deleted columns are filtered in SQL', () => {
    const { svc } = setup();
    const sql = svc.rowCandidatesQuery('zorb:*', USER, {}, 30).compile().sql.replace(/\s+/g, ' ');
    // the cells handed back are the live ones
    expect(sql).toMatch(/jsonb_each\(r\.cells\) e where exists \(select 1 from base_properties bp where bp\.page_id = r\.page_id and bp\.id = e\.key and bp\.deleted_at is null\)/);
    // and the match is re-checked on them, on top of the index probe
    expect(sql).toMatch(/r\.search_tsv @@ to_tsquery\('english', \$\d+\)/);
    expect(sql).toMatch(/boswell_row_tsv\(\(select coalesce\(jsonb_object_agg/);
    expect(sql).toMatch(/offset \$\d+$/);
  });

  it('the snippet is cut from the live cells it is given', () => {
    const h = rowToHit(rowRec({ cells: { live: 'only the live zorblax' } }), 'zorblax', new Set(['db1']));
    expect(h.snippet).toMatch(/<b>zorblax<\/b>/);
  });

  it('pagedKeep pages past rows the permission filter drops, bounded', async () => {
    const pages = [['x1', 'x2', 'x3'], ['x4', 'ok1', 'x5'], ['ok2', 'x6', 'x7'], ['x8']];
    const fetched: number[] = [];
    const out = await pagedKeep<string>(
      async (off) => { fetched.push(off); return pages[off / 3] ?? []; },
      async (rows) => rows.filter((r) => r.startsWith('ok')),
      3,
      2,
    );
    expect(out).toEqual(['ok1', 'ok2']);
    expect(fetched).toEqual([0, 3, 6]); // stops once the limit is filled
    const never = await pagedKeep<string>(async () => ['x', 'y', 'z'], async () => [], 3, 5);
    expect(never).toEqual([]);
    let calls = 0;
    await pagedKeep<string>(async () => { calls++; return ['x', 'y', 'z']; }, async () => [], 3, 5);
    expect(calls).toBe(MAX_ROUNDS);
  });

  it('attachment hits fill the limit across candidate pages', async () => {
    // 3 per page (limit 1 => n 3): page 1 all restricted, page 2 has one open file
    let call = 0;
    const { db, seen } = fakeDb((q) => {
      if (/from "attachments" as "a"/.test(q.sql)) {
        call++;
        return call === 1
          ? [att({ id: 'a1', pageId: 'secret' }), att({ id: 'a2', pageId: 'secret' }), att({ id: 'a3', pageId: 'secret' })]
          : [att({ id: 'a4', pageId: 'open' })];
      }
      return [];
    });
    const svc = new BoswellSearchService(
      db as any,
      { searchPage: jest.fn() } as any,
      { getUserSpaceIdsQuery: () => db.selectFrom('spaceMembers').select('spaceId') } as any,
      { filterAccessiblePageIds: jest.fn(async ({ pageIds }: any) => pageIds.filter((i: string) => i === 'open')) } as any,
    );
    const hits = await svc.extraHits('plan', USER, { kinds: ['attachment'], limit: 1 });
    expect(hits.map((h) => h.attachmentId)).toEqual(['a4']);
    const offsets = seen.filter((q) => /from "attachments" as "a"/.test(q.sql)).map((q) => q.parameters[q.parameters.length - 1]);
    expect(offsets).toEqual([0, 3]);
  });
});
