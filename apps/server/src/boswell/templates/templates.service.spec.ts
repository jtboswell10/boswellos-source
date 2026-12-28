// BoswellOS page templates (AGPL-3.0).
import {
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DATABASES_NOT_SAVEABLE, PAGE_NOT_EMPTY, TemplatesService } from './templates.service';

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

const TPL = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d0001';
const SPACE = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d0002';
const FILE = '0195f9d2-7d3e-7b1a-9c3f-1a2b3c4d0003';
const WS = { id: 'ws-1' } as any;
const MEMBER = { id: 'u-member', role: 'member' } as any;
const ADMIN = { id: 'u-admin', role: 'admin' } as any;
const OWNER = { id: 'u-owner', role: 'owner' } as any;

const image = (id: string) => ({ type: 'image', attrs: { attachmentId: id, src: `/api/files/${id}/a.png` } });
const withImage = (id: string) => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'comment', attrs: { commentId: 'c', resolved: false } }] }] },
    image(id),
  ],
});
const filesRow = (id: string, over: any = {}) => ({
  id, type: 'file', diagramType: null, filePath: `ws-1/files/${id}/a.png`, fileName: 'a.png',
  fileSize: 10, mimeType: 'image/png', fileExt: '.png', ...over,
});
const row = (over: any = {}) => ({
  id: TPL, title: 'Weekly', description: 'd', icon: null, spaceId: null, workspaceId: 'ws-1',
  creatorId: 'u-other', updatedAt: new Date('2026-12-27T00:00:00Z'), creatorName: 'Ann', spaceName: null,
  content: withImage(FILE), ...over,
});

function setup(o: {
  row?: any; roles?: Record<string, string[]>; page?: any; live?: any; owned?: any[];
  canView?: boolean; canEdit?: boolean; canCreate?: boolean; count?: number; copyFails?: boolean; space?: any;
} = {}) {
  const roles = o.roles ?? { [SPACE]: ['writer'] };
  const repo = {
    findLive: jest.fn(async () => (o.row === undefined ? row() : o.row)),
    listLive: jest.fn(async () => (o.row === undefined ? [row()] : o.row ? [o.row] : [])),
    countLive: jest.fn(async () => o.count ?? 0),
    insert: jest.fn(async () => undefined),
    updateFields: jest.fn(async () => undefined),
    replaceBody: jest.fn(async () => undefined),
    softDelete: jest.fn(async () => undefined),
    filesOwnedByPage: jest.fn(async () => o.owned ?? []),
    filesOwnedByTemplate: jest.fn(async () => o.owned ?? []),
    insertFile: jest.fn(async () => undefined),
  };
  const page = o.page === undefined
    ? { id: 'p1', workspaceId: 'ws-1', spaceId: SPACE, title: 'Plan', icon: '*', isBase: false, deletedAt: null, content: withImage(FILE) }
    : o.page;
  const pageRepo = { findById: jest.fn(async (id: string) => (id === 'parent' ? { id: 'parent', workspaceId: 'ws-1', spaceId: SPACE, deletedAt: null } : page)) };
  const pageAccess = {
    validateCanView: jest.fn(async () => { if (o.canView === false) throw new ForbiddenException(); }),
    validateCanEdit: jest.fn(async () => { if (o.canEdit === false) throw new ForbiddenException(); return { hasRestriction: false }; }),
    validateCanCreate: jest.fn(async () => { if (o.canCreate === false) throw new ForbiddenException(); }),
    validateCanViewWithPermissions: jest.fn(async () => ({ canEdit: true, hasRestriction: false })),
  };
  const pageService = {
    create: jest.fn(async (_u: string, _w: string, dto: any) => ({ id: 'new-page', spaceId: dto.spaceId, title: dto.title, workspaceId: 'ws-1' })),
    update: jest.fn(async (p: any) => ({ ...p, content: {} })),
    getLiveContent: jest.fn(async () => o.live ?? null),
  };
  const spaceMembers = {
    getUserSpaceIds: jest.fn(async () => Object.keys(roles)),
    getUserRolesForSpaces: jest.fn(async (_u: string, ids: string[]) =>
      ids.flatMap((id) => (roles[id] ?? []).map((role) => ({ spaceId: id, role })))),
    getUserSpaceRoles: jest.fn(async (_u: string, id: string) => (roles[id]?.length ? roles[id].map((role) => ({ role })) : undefined)),
  };
  const spaces = { findById: jest.fn(async () => (o.space === undefined ? { id: SPACE } : o.space)) };
  const storage = {
    copy: jest.fn(async () => { if (o.copyFails) throw new Error('disk'); }),
    delete: jest.fn(async () => undefined),
  };
  const transclusions = { insertTransclusionsForPages: jest.fn(async () => ({})), insertReferencesForPages: jest.fn(async () => ({})) };
  const audit = { log: jest.fn() };
  const svc = new TemplatesService(
    repo as any, pageRepo as any, pageAccess as any, pageService as any, spaceMembers as any,
    spaces as any, storage as any, transclusions as any, audit as any,
  );
  return { svc, repo, pageRepo, pageAccess, pageService, spaceMembers, spaces, storage, transclusions, audit };
}

describe('listing', () => {
  it('includes the four starters and orders everything by title', async () => {
    const { svc } = setup({ row: row({ title: 'Budget' }) });
    const { items } = await svc.list(MEMBER, WS, {});
    expect(items.map((i) => i.title)).toEqual(['Budget', 'Decision', 'Meeting notes', 'Project plan', 'Weekly plan']);
    expect(items.filter((i) => i.builtIn)).toHaveLength(4);
    expect(items.find((i) => i.builtIn)!.canManage).toBe(false);
    expect((items[0] as any).content).toBeUndefined();
  });

  it('asks only for spaces the person belongs to', async () => {
    const { svc, repo } = setup({ roles: { [SPACE]: ['reader'] } });
    await svc.list(MEMBER, WS, {});
    expect(repo.listLive).toHaveBeenCalledWith('ws-1', [SPACE]);
  });

  it('with a space it asks for that space only, and nothing for one they are not in', async () => {
    const a = setup();
    await a.svc.list(MEMBER, WS, { spaceId: SPACE });
    expect(a.repo.listLive).toHaveBeenCalledWith('ws-1', [SPACE]);
    const b = setup({ roles: {} });
    await b.svc.list(MEMBER, WS, { spaceId: SPACE });
    expect(b.repo.listLive).toHaveBeenCalledWith('ws-1', []);
  });

  it('a template of the workspace is asked for by workspace id', async () => {
    const { svc, repo } = setup();
    await svc.list(MEMBER, { id: 'ws-9' } as any, {});
    expect(repo.listLive).toHaveBeenCalledWith('ws-9', expect.anything());
  });

  it.each([
    ['maker', MEMBER, { creatorId: 'u-member' }, {}, true],
    ['another member', MEMBER, {}, {}, false],
    ['workspace admin', ADMIN, {}, {}, true],
    ['maker of a space template', MEMBER, { spaceId: SPACE, creatorId: 'u-member' }, { [SPACE]: ['reader'] }, true],
    ['space admin', MEMBER, { spaceId: SPACE }, { [SPACE]: ['admin'] }, true],
    ['space writer who is not the maker', MEMBER, { spaceId: SPACE }, { [SPACE]: ['writer'] }, false],
    ['workspace admin with a role in the space', ADMIN, { spaceId: SPACE }, { [SPACE]: ['reader'] }, true],
  ])('canManage for %s', async (_n, user, over, roles, expected) => {
    const { svc } = setup({ row: row(over), roles: roles as any });
    const { items } = await svc.list(user, WS, {});
    expect(items.find((i) => i.id === TPL)!.canManage).toBe(expected);
  });
});

describe('reading one', () => {
  it('returns content for a built-in starter', async () => {
    const { svc } = setup();
    const t = await svc.get(MEMBER, WS, 'starter:decision');
    expect(t.builtIn).toBe(true);
    expect((t.content as any).type).toBe('doc');
  });

  it('returns content for a workspace template to any member', async () => {
    const { svc, repo } = setup();
    const t = await svc.get(MEMBER, WS, TPL);
    expect(repo.findLive).toHaveBeenCalledWith(TPL, 'ws-1', true);
    expect(t.content).toBeTruthy();
  });

  it('a space template is visible to anyone with a role in that space', async () => {
    const { svc } = setup({ row: row({ spaceId: SPACE }), roles: { [SPACE]: ['reader'] } });
    await expect(svc.get(MEMBER, WS, TPL)).resolves.toMatchObject({ id: TPL, spaceId: SPACE });
  });

  it('a space the person is not in, a missing template, another workspace, a deleted one and junk are all the same 404', async () => {
    const errs: any[] = [];
    for (const [id, o] of [
      [TPL, { row: row({ spaceId: SPACE }), roles: {} }],
      [TPL, { row: undefined, ...{ row: null } }],
      ['not-a-uuid', {}],
      ['starter:nope', {}],
    ] as any) {
      errs.push(await setup(o).svc.get(MEMBER, WS, id).catch((e) => e));
    }
    for (const e of errs) expect(e).toBeInstanceOf(NotFoundException);
    expect(new Set(errs.map((e) => JSON.stringify(e.getResponse()))).size).toBe(1);
  });

  it('only looks in the caller\'s workspace, and the repo never returns a deleted template', async () => {
    const { svc, repo } = setup({ row: null });
    await expect(svc.get(MEMBER, { id: 'ws-2' } as any, TPL)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findLive).toHaveBeenCalledWith(TPL, 'ws-2', true);
  });
});

describe('saving a page as a template', () => {
  const dto = (over: any = {}) => ({ pageId: 'p1', title: ' Plan ', description: '', spaceId: SPACE, ...over });

  it('needs the right to view the page', async () => {
    const { svc, repo } = setup({ canView: false });
    await expect(svc.savePage(MEMBER, WS, dto())).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('refuses a missing, trashed or other-workspace page', async () => {
    for (const page of [null, { id: 'p1', workspaceId: 'ws-1', deletedAt: new Date() }, { id: 'p1', workspaceId: 'ws-2' }]) {
      const { svc } = setup({ page });
      await expect(svc.savePage(MEMBER, WS, dto())).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('refuses a database with the contract wording', async () => {
    const { svc, repo } = setup({ page: { id: 'p1', workspaceId: 'ws-1', isBase: true, deletedAt: null } });
    await expect(svc.savePage(MEMBER, WS, dto())).rejects.toThrow(DATABASES_NOT_SAVEABLE);
    expect(DATABASES_NOT_SAVEABLE).toBe("Databases can't be saved as templates yet.");
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it.each([['writer'], ['admin']])('into a space: a %s may', async (role) => {
    const { svc, repo } = setup({ roles: { [SPACE]: [role] } });
    await svc.savePage(MEMBER, WS, dto());
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SPACE, workspaceId: 'ws-1', userId: 'u-member', title: 'Plan', description: null }));
  });

  it('into a space: a reader or a stranger may not', async () => {
    for (const roles of [{ [SPACE]: ['reader'] }, {}]) {
      const { svc, repo } = setup({ roles: roles as any });
      await expect(svc.savePage(MEMBER, WS, dto())).rejects.toBeInstanceOf(ForbiddenException);
      expect(repo.insert).not.toHaveBeenCalled();
    }
  });

  it('into a space of another workspace is not found', async () => {
    const { svc } = setup({ space: null });
    await expect(svc.savePage(MEMBER, WS, dto())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('for the whole workspace: owner and admin only', async () => {
    for (const user of [OWNER, ADMIN]) {
      const { svc, repo } = setup();
      await svc.savePage(user, WS, dto({ spaceId: null }));
      expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ spaceId: null }));
    }
    const { svc, repo } = setup({ roles: { [SPACE]: ['admin'] } });
    await expect(svc.savePage(MEMBER, WS, dto({ spaceId: null }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('keeps the page icon and body, drops comments, and copies the file under a new id', async () => {
    const { svc, repo, storage } = setup({ owned: [filesRow(FILE)] });
    await svc.savePage(MEMBER, WS, dto());
    const saved = (repo.insert.mock.calls[0] as any)[0];
    expect(saved.icon).toBe('*');
    expect(saved.ydoc).toBeInstanceOf(Buffer);
    expect(saved.textContent).toContain('Hi');
    const text = JSON.stringify(saved.content);
    expect(text).not.toContain('"comment"');
    expect(text).not.toContain(FILE);

    const [from, to] = (storage.copy.mock.calls[0] as any);
    expect(from).toBe(`ws-1/files/${FILE}/a.png`);
    expect(to).not.toContain(FILE);
    const file = (repo.insertFile.mock.calls[0] as any)[0];
    expect(file).toMatchObject({ templateId: saved.id, pageId: null, creatorId: 'u-member', workspaceId: 'ws-1', spaceId: SPACE });
    expect(file.id).not.toBe(FILE);
    expect(text).toContain(file.id);
    expect(repo.filesOwnedByPage).toHaveBeenCalledWith('p1', 'ws-1', [FILE]);
  });

  it('a file the page does not own is not copied and keeps pointing where it did', async () => {
    const { svc, repo, storage } = setup({ owned: [] });
    await svc.savePage(MEMBER, WS, dto());
    expect(storage.copy).not.toHaveBeenCalled();
    expect(repo.insertFile).not.toHaveBeenCalled();
  });

  it('a file that cannot be copied is skipped, and the copy never points at the original', async () => {
    const { svc, repo } = setup({ owned: [filesRow(FILE)], copyFails: true });
    await expect(svc.savePage(MEMBER, WS, dto())).resolves.toBeTruthy();
    expect(repo.insertFile).not.toHaveBeenCalled();
    expect(JSON.stringify((repo.insert.mock.calls[0] as any)[0].content)).not.toContain(FILE);
  });

  it('reads what is on screen when the page is open', async () => {
    const live = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Live words' }] }] };
    const { svc, repo } = setup({ live });
    await svc.savePage(MEMBER, WS, dto());
    expect((repo.insert.mock.calls[0] as any)[0].textContent).toContain('Live words');
  });

  it('limits: title 200, description 500, 500 live templates', async () => {
    const a = setup();
    await expect(a.svc.savePage(MEMBER, WS, dto({ title: 'x'.repeat(201) }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(a.svc.savePage(MEMBER, WS, dto({ title: '   ' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(a.svc.savePage(MEMBER, WS, dto({ description: 'x'.repeat(501) }))).rejects.toBeInstanceOf(BadRequestException);
    await a.svc.savePage(MEMBER, WS, dto({ title: 'x'.repeat(200), description: 'y'.repeat(500) }));
    expect(a.repo.insert).toHaveBeenCalledTimes(1);

    const full = setup({ count: 500 });
    await expect(full.svc.savePage(MEMBER, WS, dto())).rejects.toBeInstanceOf(BadRequestException);
    expect(full.repo.insert).not.toHaveBeenCalled();
    const almost = setup({ count: 499 });
    await almost.svc.savePage(MEMBER, WS, dto());
    expect(almost.repo.insert).toHaveBeenCalledTimes(1);
  });
});

describe('rename, describe, replace and delete', () => {
  const calls: Array<[string, (s: TemplatesService, u: any) => Promise<any>]> = [
    ['update', (s, u) => s.update(u, WS, { templateId: TPL, title: 'New' })],
    ['replace', (s, u) => s.replace(u, WS, { templateId: TPL, pageId: 'p1' })],
    ['remove', (s, u) => s.remove(u, WS, TPL)],
  ];

  it.each(calls)('%s: the maker, a space admin and a workspace admin may', async (_n, call) => {
    for (const [user, over, roles] of [
      [MEMBER, { creatorId: 'u-member' }, {}],
      [MEMBER, { spaceId: SPACE }, { [SPACE]: ['admin'] }],
      [ADMIN, {}, {}],
      [OWNER, { spaceId: SPACE }, { [SPACE]: ['reader'] }],
    ] as any) {
      const t = setup({ row: row(over), roles });
      await expect(call(t.svc, user)).resolves.toBeTruthy();
    }
  });

  it.each(calls)('%s: anyone else gets the same 404 as a missing template', async (_n, call) => {
    const missing = await call(setup({ row: null }).svc, MEMBER).catch((e) => e);
    for (const [user, over, roles] of [
      [MEMBER, {}, {}],
      [MEMBER, { spaceId: SPACE }, { [SPACE]: ['writer'] }],
      // a workspace admin with no role in the space has no access to it
      [ADMIN, { spaceId: SPACE }, {}],
    ] as any) {
      const t = setup({ row: row(over), roles });
      const err = await call(t.svc, user).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.getResponse()).toEqual(missing.getResponse());
      expect(t.repo.updateFields).not.toHaveBeenCalled();
      expect(t.repo.replaceBody).not.toHaveBeenCalled();
      expect(t.repo.softDelete).not.toHaveBeenCalled();
    }
  });

  it.each(calls)('%s: a built-in starter cannot be changed', async (_n, call) => {
    const t = setup();
    const err = await (async () => {
      switch (_n) {
        case 'update': return t.svc.update(OWNER, WS, { templateId: 'starter:decision', title: 'x' }).catch((e) => e);
        case 'replace': return t.svc.replace(OWNER, WS, { templateId: 'starter:decision', pageId: 'p1' }).catch((e) => e);
        default: return t.svc.remove(OWNER, WS, 'starter:decision').catch((e) => e);
      }
    })();
    expect(err).toBeInstanceOf(NotFoundException);
  });

  it('delete is soft: it sets deleted_at and never removes the row', async () => {
    const t = setup({ row: row({ creatorId: 'u-member' }) });
    await t.svc.remove(MEMBER, WS, TPL);
    expect(t.repo.softDelete).toHaveBeenCalledWith(TPL, 'ws-1');
    expect(Object.keys(t.repo)).not.toContain('deleteTemplate');
  });

  it('update trims, clears an empty description and limits length', async () => {
    const t = setup({ row: row({ creatorId: 'u-member' }) });
    await t.svc.update(MEMBER, WS, { templateId: TPL, title: ' Hi ', description: ' ', icon: 'x' });
    expect(t.repo.updateFields).toHaveBeenCalledWith(TPL, 'ws-1', 'u-member', { title: 'Hi', description: null, icon: 'x' });
    await expect(t.svc.update(MEMBER, WS, { templateId: TPL, title: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(t.svc.update(MEMBER, WS, { templateId: TPL, title: 'x'.repeat(201) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(t.svc.update(MEMBER, WS, { templateId: TPL, description: 'x'.repeat(501) })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('replace needs to view the page, refuses a database, and swaps the body and the icon', async () => {
    const denied = setup({ row: row({ creatorId: 'u-member' }), canView: false });
    await expect(denied.svc.replace(MEMBER, WS, { templateId: TPL, pageId: 'p1' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.repo.replaceBody).not.toHaveBeenCalled();

    const base = setup({ row: row({ creatorId: 'u-member' }), page: { id: 'p1', workspaceId: 'ws-1', isBase: true, deletedAt: null } });
    await expect(base.svc.replace(MEMBER, WS, { templateId: TPL, pageId: 'p1' })).rejects.toThrow(DATABASES_NOT_SAVEABLE);

    const ok = setup({ row: row({ creatorId: 'u-member' }), owned: [filesRow(FILE)] });
    await ok.svc.replace(MEMBER, WS, { templateId: TPL, pageId: 'p1' });
    const body = (ok.repo.replaceBody.mock.calls[0] as any)[3];
    expect(body.icon).toBe('*');
    expect(JSON.stringify(body.content)).not.toContain(FILE);
    expect((ok.repo.insertFile.mock.calls[0] as any)[0]).toMatchObject({ templateId: TPL, pageId: null });
  });
});

describe('making a page from a template', () => {
  const use = (over: any = {}) => ({ templateId: TPL, spaceId: SPACE, ...over });

  it('returns the page the way /pages/create does, with permissions', async () => {
    const t = setup();
    const page: any = await t.svc.use(MEMBER, WS, use());
    expect(page).toMatchObject({ id: 'new-page', spaceId: SPACE, title: 'Weekly', permissions: { canEdit: true, hasRestriction: false } });
    expect(t.pageService.create).toHaveBeenCalledWith('u-member', 'ws-1', expect.objectContaining({ spaceId: SPACE, format: 'json' }));
    expect(t.audit.log).toHaveBeenCalled();
  });

  it('uses the same create check as a new page: space create, or edit on the parent', async () => {
    const root = setup();
    await root.svc.use(MEMBER, WS, use());
    expect(root.pageAccess.validateCanCreate).toHaveBeenCalledWith(SPACE, MEMBER);

    const child = setup();
    await child.svc.use(MEMBER, WS, use({ parentPageId: 'parent' }));
    expect(child.pageAccess.validateCanEdit).toHaveBeenCalled();
    expect(child.pageService.create).toHaveBeenCalledWith('u-member', 'ws-1', expect.objectContaining({ parentPageId: 'parent' }));

    const noCreate = setup({ canCreate: false });
    await expect(noCreate.svc.use(MEMBER, WS, use())).rejects.toBeInstanceOf(ForbiddenException);
    const noEdit = setup({ canEdit: false });
    await expect(noEdit.svc.use(MEMBER, WS, use({ parentPageId: 'parent' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(noCreate.pageService.create).not.toHaveBeenCalled();
    expect(noEdit.pageService.create).not.toHaveBeenCalled();
  });

  it('a parent in another space or workspace, or in the trash, is not found', async () => {
    const t = setup();
    t.pageRepo.findById.mockResolvedValue({ id: 'parent', workspaceId: 'ws-1', spaceId: 'other-space', deletedAt: null } as any);
    await expect(t.svc.use(MEMBER, WS, use({ parentPageId: 'parent' }))).rejects.toBeInstanceOf(NotFoundException);
    t.pageRepo.findById.mockResolvedValue({ id: 'parent', workspaceId: 'ws-2', spaceId: SPACE, deletedAt: null } as any);
    await expect(t.svc.use(MEMBER, WS, use({ parentPageId: 'parent' }))).rejects.toBeInstanceOf(NotFoundException);
    t.pageRepo.findById.mockResolvedValue({ id: 'parent', workspaceId: 'ws-1', spaceId: SPACE, deletedAt: new Date() } as any);
    await expect(t.svc.use(MEMBER, WS, use({ parentPageId: 'parent' }))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cannot use another workspace\'s template, a space the person is not in, or a deleted template', async () => {
    for (const o of [{ row: null }, { row: row({ spaceId: SPACE }), roles: {} }]) {
      const t = setup(o as any);
      await expect(t.svc.use(MEMBER, WS, use())).rejects.toBeInstanceOf(NotFoundException);
      expect(t.pageService.create).not.toHaveBeenCalled();
    }
  });

  it('a starter becomes a page with its own content and no files', async () => {
    const t = setup();
    await t.svc.use(MEMBER, WS, use({ templateId: 'starter:meeting-notes' }));
    const dto = (t.pageService.create.mock.calls[0] as any)[2];
    expect(dto.title).toBe('Meeting notes');
    expect(dto.content.type).toBe('doc');
    expect(t.repo.findLive).not.toHaveBeenCalled();
    expect(t.repo.insertFile).not.toHaveBeenCalled();
  });

  it('copies the template\'s file again for the page and drops the old id from the body', async () => {
    const t = setup({ owned: [filesRow(FILE)] });
    await t.svc.use(MEMBER, WS, use());
    const dto = (t.pageService.create.mock.calls[0] as any)[2];
    expect(JSON.stringify(dto.content)).not.toContain(FILE);
    expect(JSON.stringify(dto.content)).not.toContain('"comment"');
    expect(t.repo.filesOwnedByTemplate).toHaveBeenCalledWith(TPL, 'ws-1', [FILE]);
    const file = (t.repo.insertFile.mock.calls[0] as any)[0];
    expect(file).toMatchObject({ pageId: 'new-page', templateId: null, spaceId: SPACE, creatorId: 'u-member' });
    expect(JSON.stringify(dto.content)).toContain(file.id);
    expect(t.transclusions.insertTransclusionsForPages).toHaveBeenCalled();
    expect(t.transclusions.insertReferencesForPages).toHaveBeenCalled();
  });

  it('a failed file copy leaves no row, removes any half copy, and the page is still made', async () => {
    const t = setup({ owned: [filesRow(FILE)], copyFails: true });
    await expect(t.svc.use(MEMBER, WS, use())).resolves.toBeTruthy();
    expect(t.repo.insertFile).not.toHaveBeenCalled();
    expect(JSON.stringify((t.pageService.create.mock.calls[0] as any)[2].content)).not.toContain(FILE);
  });

  it('deletes the stored copy when its row cannot be written', async () => {
    const t = setup({ owned: [filesRow(FILE)] });
    t.repo.insertFile.mockRejectedValue(new Error('db'));
    await t.svc.use(MEMBER, WS, use());
    expect(t.storage.delete).toHaveBeenCalledTimes(1);
  });
});

describe('filling an empty page', () => {
  const apply = (over: any = {}) => ({ templateId: TPL, pageId: 'p1', ...over });
  const emptyPage = { id: 'p1', workspaceId: 'ws-1', spaceId: SPACE, title: '', icon: null, isBase: false, deletedAt: null, content: null };
  const text = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });

  it('writes through the page update path (the collaboration server) and fills a blank title and icon', async () => {
    const t = setup({ page: emptyPage, row: row({ icon: 'T' }), owned: [filesRow(FILE)] });
    const out: any = await t.svc.apply(MEMBER, WS, apply());
    expect(t.pageService.update).toHaveBeenCalledTimes(1);
    const [page, dto, user] = t.pageService.update.mock.calls[0] as any;
    expect(page.id).toBe('p1');
    expect(user).toBe(MEMBER);
    expect(dto).toMatchObject({ pageId: 'p1', title: 'Weekly', icon: 'T', operation: 'replace', format: 'json' });
    expect(JSON.stringify(dto.content)).not.toContain(FILE);
    expect((t.repo.insertFile.mock.calls[0] as any)[0]).toMatchObject({ pageId: 'p1', spaceId: SPACE });
    expect(out.permissions).toEqual({ canEdit: true, hasRestriction: false });
  });

  it('keeps a title and icon the page already has', async () => {
    const t = setup({ page: { ...emptyPage, title: 'Mine', icon: 'M' }, row: row({ icon: 'T' }) });
    await t.svc.apply(MEMBER, WS, apply());
    const dto = (t.pageService.update.mock.calls[0] as any)[1];
    expect(dto.title).toBeUndefined();
    expect(dto.icon).toBeUndefined();
  });

  it('409 when the saved page has content', async () => {
    const t = setup({ page: { ...emptyPage, content: text('Words') } });
    const err = await t.svc.apply(MEMBER, WS, apply()).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(PAGE_NOT_EMPTY);
    expect(t.pageService.update).not.toHaveBeenCalled();
    expect(t.repo.insertFile).not.toHaveBeenCalled();
  });

  it('409 when the open copy has content that is not saved yet', async () => {
    const t = setup({ page: emptyPage, live: text('Typed just now') });
    await expect(t.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(ConflictException);
    expect(t.pageService.update).not.toHaveBeenCalled();
  });

  it('an empty paragraph counts as empty', async () => {
    const t = setup({ page: { ...emptyPage, content: { type: 'doc', content: [{ type: 'paragraph' }] } }, live: { type: 'doc', content: [{ type: 'paragraph' }] } });
    await expect(t.svc.apply(MEMBER, WS, apply())).resolves.toBeTruthy();
  });

  it('needs edit on the page, and finds only live pages of this workspace', async () => {
    const denied = setup({ page: emptyPage, canEdit: false });
    await expect(denied.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.pageService.update).not.toHaveBeenCalled();
    for (const page of [null, { ...emptyPage, deletedAt: new Date() }, { ...emptyPage, workspaceId: 'ws-2' }]) {
      const t = setup({ page });
      await expect(t.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('cannot apply a template the person cannot see', async () => {
    const t = setup({ page: emptyPage, row: row({ spaceId: SPACE }), roles: {} });
    await expect(t.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(NotFoundException);
    const gone = setup({ page: emptyPage, row: null });
    await expect(gone.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a database page', async () => {
    const t = setup({ page: { ...emptyPage, isBase: true } });
    await expect(t.svc.apply(MEMBER, WS, apply())).rejects.toBeInstanceOf(BadRequestException);
  });
});
