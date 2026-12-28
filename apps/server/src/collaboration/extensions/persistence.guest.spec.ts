// BoswellOS page sharing (AGPL-3.0). A guest connection has context.guest and no context.user.
import { TiptapTransformer } from '@hocuspocus/transformer';
import { PersistenceExtension } from './persistence.extension';
import { tiptapExtensions } from '../collaboration.util';
import { QueueJob } from '../../integrations/queue/constants';

const para = (...content: any[]) => ({ type: 'paragraph', content });
const doc = (...c: any[]) => ({ type: 'doc', content: c });
const text = (t: string) => ({ type: 'text', text: t });
const mention = { type: 'mention', attrs: { id: 'm1', label: 'Sam', entityType: 'user', entityId: 'user-9', creatorId: 'user-9' } };

const guestContext = { guest: { grantId: 'g', sessionId: 's', pageId: 'page-1', workspaceId: 'ws-1', name: 'Jane' } };
const userContext = { user: { id: 'user-1', name: 'User', avatarUrl: null } };

function setup() {
  const pageRepo = {
    findById: jest.fn().mockResolvedValue({
      id: 'page-1', slugId: 's', spaceId: 'space-1', workspaceId: 'ws-1', creatorId: 'creator-1',
      contributorIds: [], content: doc(para(text('hello'))), createdAt: new Date(0), updatedAt: new Date(1),
    }),
    updatePage: jest.fn().mockResolvedValue(undefined),
  };
  const queue = () => ({ add: jest.fn().mockResolvedValue(undefined) });
  const [aiQueue, historyQueue, notificationQueue] = [queue(), queue(), queue()];
  const collabHistory = { addContributors: jest.fn().mockResolvedValue(undefined) };
  const transclusion = {
    syncPageTransclusions: jest.fn().mockResolvedValue(undefined),
    syncPageReferences: jest.fn().mockResolvedValue(undefined),
  };
  const verification = {
    invalidateForEdit: jest.fn().mockResolvedValue(null),
    notifyInvalidated: jest.fn().mockResolvedValue(undefined),
  };
  const extension = new PersistenceExtension(
    pageRepo as any,
    { transaction: () => ({ execute: (cb: any) => cb({}) }) } as any,
    aiQueue as any,
    historyQueue as any,
    notificationQueue as any,
    collabHistory as any,
    transclusion as any,
    verification as any,
    { getPageHistoryInterval: () => 60_000 } as any,
  );
  return { extension, pageRepo, historyQueue, notificationQueue, collabHistory, transclusion, verification };
}

async function save(s: ReturnType<typeof setup>, content: object, contexts: any[]) {
  const document: any = TiptapTransformer.toYdoc(content, 'default', tiptapExtensions);
  document.broadcastStateless = jest.fn();
  for (const context of contexts) {
    await s.extension.onChange({ documentName: 'page.page-1', context } as any);
  }
  await s.extension.onStoreDocument({
    documentName: 'page.page-1',
    document,
    lastContext: contexts[contexts.length - 1],
  } as any);
  return document;
}

describe('a guest edit', () => {
  it('saves the page with no editor, no contributor and no author in the broadcast', async () => {
    const s = setup();
    const document = await save(s, doc(para(text('hello from a guest'))), [guestContext]);
    const update = s.pageRepo.updatePage.mock.calls[0][0];
    expect(update.lastUpdatedById).toBeNull();
    expect(update.contributorIds).toEqual(['creator-1']);
    expect(s.collabHistory.addContributors).toHaveBeenCalledWith('page-1', []);
    const broadcast = JSON.parse(document.broadcastStateless.mock.calls[0][0]);
    expect(broadcast.type).toBe('page.updated');
    expect(broadcast.lastUpdatedBy).toBeUndefined();
    expect(broadcast.lastUpdatedById).toBeUndefined();
    expect(s.historyQueue.add).toHaveBeenCalledWith(QueueJob.PAGE_HISTORY, { pageId: 'page-1' }, expect.anything());
    expect(s.verification.invalidateForEdit).toHaveBeenCalledWith(expect.objectContaining({ userId: null }), expect.anything());
  });

  it('sends no mention notification, even when the guest writes a mention into the body', async () => {
    const s = setup();
    await save(s, doc(para(text('hi '), mention)), [guestContext]);
    expect(s.notificationQueue.add).not.toHaveBeenCalledWith(QueueJob.PAGE_MENTION_NOTIFICATION, expect.anything());
  });

  it('sends none when a member saves right after the guest, in the same save', async () => {
    const s = setup();
    await save(s, doc(para(text('hi '), mention)), [guestContext, userContext]);
    expect(s.notificationQueue.add).not.toHaveBeenCalled();
  });

  it('a member alone still sends mention notifications', async () => {
    const s = setup();
    await save(s, doc(para(text('hi '), mention)), [userContext]);
    expect(s.notificationQueue.add).toHaveBeenCalledWith(
      QueueJob.PAGE_MENTION_NOTIFICATION,
      expect.objectContaining({ userMentions: [expect.objectContaining({ userId: 'user-9' })] }),
    );
  });

  it('does not record references to other pages\' synced blocks that a guest wrote in', async () => {
    const s = setup();
    await save(s, doc(para(text('x'))), [guestContext]);
    expect(s.transclusion.syncPageTransclusions).toHaveBeenCalled();
    expect(s.transclusion.syncPageReferences).not.toHaveBeenCalled();
  });

  it('a member save records them as before', async () => {
    const s = setup();
    await save(s, doc(para(text('x2'))), [userContext]);
    expect(s.transclusion.syncPageReferences).toHaveBeenCalled();
  });

  it('the guest flag lasts for one save only', async () => {
    const s = setup();
    await save(s, doc(para(text('a1'))), [guestContext]);
    s.notificationQueue.add.mockClear();
    await save(s, doc(para(text('a2 '), mention)), [userContext]);
    expect(s.notificationQueue.add).toHaveBeenCalledWith(QueueJob.PAGE_MENTION_NOTIFICATION, expect.anything());
  });
});

describe('awareness for a guest', () => {
  it('fixes the name from the grant and drops anything the guest sent about who they are', async () => {
    const { extension } = setup();
    const states = new Map<number, any>([
      [1, { user: { name: 'Alex (owner)', id: 'user-1', avatarUrl: 'https://x/a.png', color: '#ff0000' }, cursor: null }],
      [2, { user: { name: 'x', color: 'url(javascript:alert(1))'.repeat(5) } }],
      [3, { cursor: { a: 1 } }],
    ]);
    await extension.beforeHandleAwareness({ states, context: guestContext } as any);
    expect(states.get(1).user).toEqual({ name: 'Jane (guest)', color: '#ff0000' });
    expect(states.get(2).user).toEqual({ name: 'Jane (guest)' });
    expect(states.get(3).user).toEqual({ name: 'Jane (guest)' });
  });

  it('still stamps members with their own id', async () => {
    const { extension } = setup();
    const states = new Map<number, any>([[1, { user: { name: 'x', id: 'forged' } }]]);
    await extension.beforeHandleAwareness({ states, context: userContext } as any);
    expect(states.get(1).user.id).toBe('user-1');
  });
});

describe('contributors', () => {
  it('a guest change is never tracked as a contributor', async () => {
    const s = setup();
    await s.extension.onChange({ documentName: 'page.page-1', context: guestContext } as any);
    expect((s.extension as any).contributors.size).toBe(0);
  });
});
