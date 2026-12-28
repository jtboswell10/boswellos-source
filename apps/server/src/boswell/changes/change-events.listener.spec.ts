// BoswellOS connectors (AGPL-3.0). Page created events become page.created
// changes, except database pages (the database code notes those).
import { ChangeEventsListener } from './change-events.listener';
import { runAsRequestActor } from './request-actor';

const WS = '00000000-0000-4000-8000-000000000001';
const SP = '00000000-0000-4000-8000-000000000002';
const P1 = '00000000-0000-4000-8000-000000000003';
const P2 = '00000000-0000-4000-8000-000000000004';
const P3 = '00000000-0000-4000-8000-000000000005';
const U = '00000000-0000-4000-8000-0000000000a1';
const brief = (id: string, over: any = {}) => ({ id, slugId: 's', spaceId: SP, workspaceId: WS, title: 'T', creatorId: U, isBase: false, deletedAt: null, parentPageId: null, ...over });

describe('ChangeEventsListener', () => {
  it('records created pages with the creator as actor, skips databases and trashed pages', async () => {
    const changes: any = { recordMany: jest.fn() };
    const store: any = { pageBriefs: jest.fn(async () => [brief(P1, { parentPageId: P3 }), brief(P2, { isBase: true }), brief(P3, { deletedAt: new Date() })]) };
    const l = new ChangeEventsListener(changes, store);
    await l.recordCreated([P1, P2, P3], WS);
    const rows = changes.recordMany.mock.calls[0][0];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'page.created', pageId: P1, actorId: U, title: 'T', detail: { parentPageId: P3 } });
  });

  it('takes actor_is_bot from the request that made the page, and looks it up otherwise', async () => {
    const changes: any = { recordMany: jest.fn() };
    const store: any = { pageBriefs: jest.fn(async () => [brief(P1)]) };
    const l = new ChangeEventsListener(changes, store);
    l.lookupDelayMs = 0;
    // a bot's own request: certain
    runAsRequestActor({ userId: U, isBot: true }, () => l.handlePageCreated({ pageIds: [P1], workspaceId: WS }));
    // a person's request: certain, even if the person owns an API key
    runAsRequestActor({ userId: U, isBot: false }, () => l.handlePageCreated({ pageIds: [P1], workspaceId: WS }));
    // a request by somebody else, or no request at all: left to the lookup
    runAsRequestActor({ userId: 'someone-else', isBot: true }, () => l.handlePageCreated({ pageIds: [P1], workspaceId: WS }));
    l.handlePageCreated({ pageIds: [P1], workspaceId: WS });
    await new Promise((r) => setTimeout(r, 20));
    expect(changes.recordMany.mock.calls.map((c: any[]) => c[0][0].actorIsBot)).toEqual([true, false, undefined, undefined]);
  });

  it('ignores pages from another workspace', async () => {
    const changes: any = { recordMany: jest.fn() };
    const store: any = { pageBriefs: jest.fn(async () => [brief(P1, { workspaceId: 'other' })]) };
    await new ChangeEventsListener(changes, store).recordCreated([P1], WS);
    expect(changes.recordMany.mock.calls[0][0]).toEqual([]);
  });

  it('waits a moment so a page made inside a transaction is visible, and never throws', async () => {
    jest.useFakeTimers();
    try {
      const changes: any = { recordMany: jest.fn() };
      const store: any = { pageBriefs: jest.fn(async () => [brief(P1)]) };
      const l = new ChangeEventsListener(changes, store);
      expect(() => l.handlePageCreated({ pageIds: [P1], workspaceId: WS })).not.toThrow();
      expect(store.pageBriefs).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1100);
      expect(store.pageBriefs).toHaveBeenCalledTimes(1);
      expect(() => l.handlePageCreated(undefined as any)).not.toThrow();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a lookup failure is swallowed', async () => {
    const changes: any = { recordMany: jest.fn() };
    const store: any = { pageBriefs: jest.fn(async () => { throw new Error('db down'); }) };
    await expect(new ChangeEventsListener(changes, store).recordCreated([P1], WS)).resolves.toBeUndefined();
    expect(changes.recordMany).not.toHaveBeenCalled();
  });
});
