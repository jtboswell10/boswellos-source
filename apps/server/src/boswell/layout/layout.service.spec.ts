// BoswellOS layout (AGPL-3.0).
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import WorkspaceAbilityFactory from '../../core/casl/abilities/workspace-ability.factory';
import { LayoutService } from './layout.service';

const ws = { id: 'w1' } as any;
const person = (role: string) => ({ id: 'u1', role, workspaceId: 'w1' }) as any;
const page = {
  id: 'p1', slugId: 'abc', title: 'Welcome', icon: null, spaceId: 's1', workspaceId: 'w1',
  deletedAt: null, space: { id: 's1', slug: 'family', name: 'Family' },
};
const START = {
  id: 'p1', slugId: 'abc', title: 'Welcome', icon: null, spaceSlug: 'family', spaceName: 'Family',
};

function build(over: { stored?: any; startPageId?: string | null; page?: any; view?: jest.Mock } = {}) {
  const repo = {
    findUserLayout: jest.fn(async () => over.stored ?? {}),
    findStartPageId: jest.fn(async () => over.startPageId ?? null),
    findSuggestedSpaceIds: jest.fn(async () => ['s2', 's1']),
    mergeUserLayout: jest.fn(async () => undefined),
    setStartPageId: jest.fn(async () => undefined),
  };
  const view = over.view ?? jest.fn(async () => undefined);
  const service = new LayoutService(
    repo as any,
    { getUserSpaceIds: async () => ['s1', 's2'] } as any,
    { findById: async () => ('page' in over ? over.page : page) } as any,
    { validateCanView: view } as any,
    new WorkspaceAbilityFactory(),
  );
  return { service, repo, view };
}

describe('LayoutService', () => {
  it('answers with the defaults for someone who never changed anything', async () => {
    expect(await build().service.get(person('member'), ws)).toEqual({
      pinned: null, hidden: [], suggested: ['s2', 's1'], welcomeDismissed: false, startPage: null,
    });
  });

  it('gives back only spaces the person can see, once each and in their order', async () => {
    const { service } = build({
      stored: { pinned: ['s2', 'gone', 's1', 's2'], hidden: ['gone'], welcomeDismissed: true },
    });
    expect(await service.get(person('member'), ws)).toMatchObject({
      pinned: ['s2', 's1'], hidden: [], welcomeDismissed: true,
    });
  });

  it('keeps an emptied menu apart from one never customized', async () => {
    const { service } = build({ stored: { pinned: [] } });
    expect((await service.get(person('member'), ws)).pinned).toEqual([]);
  });

  it('saves only what was sent, for that person', async () => {
    const { service, repo } = build();
    await service.update(person('member'), ws, { pinned: ['s1', 's1'] });
    expect(repo.mergeUserLayout).toHaveBeenCalledWith('u1', 'w1', { pinned: ['s1'] });
    await service.update(person('member'), ws, {});
    expect(repo.mergeUserLayout).toHaveBeenCalledTimes(1);
  });

  describe('the start page', () => {
    it('shows to someone who can read it, checked fresh', async () => {
      const { service, view } = build({ startPageId: 'p1' });
      expect((await service.get(person('member'), ws)).startPage).toEqual(START);
      expect(view).toHaveBeenCalledWith(page, person('member'), { skipCache: true });
    });

    it.each([
      ['missing', { page: undefined }],
      ['deleted', { page: { ...page, deletedAt: new Date() } }],
      ['from another workspace', { page: { ...page, workspaceId: 'w2' } }],
      ['in a space that is gone or not theirs', { page: { ...page, spaceId: 's9' } }],
      ['restricted', { view: jest.fn().mockRejectedValue(new ForbiddenException()) }],
      ['in a space they left', { view: jest.fn().mockRejectedValue(new NotFoundException()) }],
    ])('is null when it is %s, and an admin cannot choose it', async (_, over) => {
      const { service, repo } = build({ startPageId: 'p1', ...over });
      expect((await service.get(person('member'), ws)).startPage).toBeNull();
      await expect(service.setStartPage(person('owner'), ws, 'p1')).rejects.toThrow(NotFoundException);
      expect(repo.setStartPageId).not.toHaveBeenCalled();
    });

    it('does not hide a real failure', async () => {
      const { service } = build({ startPageId: 'p1', view: jest.fn().mockRejectedValue(new Error('down')) });
      await expect(service.get(person('member'), ws)).rejects.toThrow('down');
    });

    it('is set and cleared by owners and admins only', async () => {
      for (const role of ['owner', 'admin']) {
        const { service, repo } = build();
        await service.setStartPage(person(role), ws, 'p1');
        await service.setStartPage(person(role), ws, null);
        expect(repo.setStartPageId.mock.calls).toEqual([['w1', 'p1'], ['w1', null]]);
      }
      const { service, repo } = build();
      for (const id of ['p1', null]) {
        await expect(service.setStartPage(person('member'), ws, id)).rejects.toThrow(ForbiddenException);
      }
      expect(repo.setStartPageId).not.toHaveBeenCalled();
    });
  });
});
