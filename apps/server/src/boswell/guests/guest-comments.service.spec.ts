// BoswellOS page sharing (AGPL-3.0).
import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { GuestCommentsService, toGuestComment } from './guest-comments.service';

const PAGE = '0192a0b4-0000-7000-8000-000000000010';
const OTHER_PAGE = '0192a0b4-0000-7000-8000-000000000011';
const PARENT = '0192a0b4-0000-7000-8000-000000000020';
const REPLY = '0192a0b4-0000-7000-8000-000000000021';
const FOREIGN = '0192a0b4-0000-7000-8000-000000000022';

const guest = (role: 'view' | 'comment' | 'edit' = 'comment') => ({
  grantId: '0192a0b4-0000-7000-8000-000000000001',
  sessionId: 's',
  role,
  email: 'jane@example.com',
  name: 'Jane Guest',
  workspaceId: 'ws',
  pageId: PAGE,
  spaceId: 'space',
});
const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Looks good' }] }] };

function setup() {
  const comments: Record<string, any> = {
    [PARENT]: { id: PARENT, pageId: PAGE, parentCommentId: null },
    [REPLY]: { id: REPLY, pageId: PAGE, parentCommentId: PARENT },
    [FOREIGN]: { id: FOREIGN, pageId: OTHER_PAGE, parentCommentId: null },
  };
  const repo = {
    findComment: jest.fn(async (id: string) => comments[id] ?? null),
    recentGuestComments: jest.fn(async () => 0),
    insertGuestComment: jest.fn(async (a: any) => ({
      id: 'new-comment',
      pageId: a.pageId,
      content: a.content,
      parentCommentId: a.parentCommentId,
      creatorId: null,
      createdAt: new Date('2026-12-22T10:00:00Z'),
      resolvedAt: null,
    })),
    listComments: jest.fn(async () => []),
  };
  const commentRepo = {
    findById: jest.fn(async () => ({ id: 'new-comment', creator: null, content: body, creatorId: null })),
  };
  const ws = { emitCommentEvent: jest.fn(async () => undefined) };
  const env = { getAppUrl: () => 'https://os.example.com' };
  const svc = new GuestCommentsService(repo as any, commentRepo as any, ws as any, env as any);
  return { svc, repo, ws, commentRepo };
}

describe('guest comments', () => {
  it('lets comment and edit roles write, but not view', async () => {
    for (const role of ['comment', 'edit'] as const) {
      const { svc } = setup();
      await expect(svc.create(guest(role), { content: body })).resolves.toHaveProperty('comment');
    }
    const { svc, repo } = setup();
    await expect(svc.create(guest('view'), { content: body })).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.insertGuestComment).not.toHaveBeenCalled();
  });

  it('does not list comments for a guest who may only view', async () => {
    const { svc, repo } = setup();
    await expect(svc.list(guest('view'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.listComments).not.toHaveBeenCalled();
  });

  it('writes a page-level comment with no user, tied to the grant', async () => {
    const { svc, repo } = setup();
    await svc.create(guest(), { content: body });
    expect(repo.insertGuestComment).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: PAGE,
        spaceId: 'space',
        workspaceId: 'ws',
        grantId: guest().grantId,
        guestName: 'Jane Guest',
        parentCommentId: null,
      }),
    );
  });

  it('cleans what the guest sends', async () => {
    const { svc, repo } = setup();
    await svc.create(guest(), {
      content: JSON.stringify({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'mention', attrs: { entityType: 'user', entityId: 'u1', label: 'Sam' } }, { type: 'text', text: 'hi' }] },
        ],
      }),
    });
    const stored = repo.insertGuestComment.mock.calls[0][0].content;
    expect(JSON.stringify(stored)).not.toContain('mention');
    expect(JSON.stringify(stored)).not.toContain('Sam');
  });

  it('accepts a reply to a top-level comment of this page only', async () => {
    const { svc, repo } = setup();
    await svc.create(guest(), { content: body, parentCommentId: PARENT });
    expect(repo.insertGuestComment.mock.calls[0][0].parentCommentId).toBe(PARENT);
    await expect(svc.create(guest(), { content: body, parentCommentId: REPLY })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(guest(), { content: body, parentCommentId: FOREIGN })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(guest(), { content: body, parentCommentId: 'nope' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create(guest(), { content: body, parentCommentId: '0192a0b4-0000-7000-8000-0000000000ff' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('slows a flood down', async () => {
    const { svc, repo } = setup();
    repo.recentGuestComments.mockResolvedValue(30);
    await expect(svc.create(guest(), { content: body })).rejects.toBeInstanceOf(HttpException);
    expect(repo.insertGuestComment).not.toHaveBeenCalled();
  });

  it('shows members the new comment live, with the guest name, and notifies nobody', async () => {
    const { svc, ws } = setup();
    await svc.create(guest(), { content: body });
    expect(ws.emitCommentEvent).toHaveBeenCalledTimes(1);
    expect(ws.emitCommentEvent).toHaveBeenCalledWith(
      'space',
      PAGE,
      expect.objectContaining({
        operation: 'commentCreated',
        pageId: PAGE,
        comment: expect.objectContaining({ id: 'new-comment', guestName: 'Jane Guest', creator: null }),
      }),
    );
    // the service has no queue at all: there is nothing it could notify through
    expect(Object.keys(svc as any).sort()).toEqual(['commentRepo', 'env', 'repo', 'ws']);
  });

  it('a failing live update does not fail the comment', async () => {
    const { svc, ws } = setup();
    ws.emitCommentEvent.mockRejectedValueOnce(new Error('redis down'));
    await expect(svc.create(guest(), { content: body })).resolves.toHaveProperty('comment');
  });

  it('never returns an email or an id of a person, only a name', async () => {
    const { svc } = setup();
    const out = await svc.create(guest(), { content: body });
    expect(out.comment.author).toEqual({ name: 'Jane Guest (guest)' });
    const s = JSON.stringify(out);
    expect(s).not.toContain('jane@example.com');
    expect(s).not.toContain('creatorId');
  });
});

describe('what a guest sees of a comment', () => {
  const ctx = guest();
  it('names a member by name only and cleans their words', () => {
    const out = toGuestComment(
      {
        id: 'c1',
        creatorId: 'user-1',
        userName: 'Alex',
        guestName: null,
        parentCommentId: null,
        createdAt: new Date('2026-12-22T10:00:00Z'),
        resolvedAt: null,
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'see ' },
                { type: 'mention', attrs: { entityType: 'page', entityId: 'secret-page', label: 'Plan', slugId: 'abc' } },
                { type: 'text', text: ' here', marks: [{ type: 'link', attrs: { href: '/s/x/p/hidden-abc', internal: true } }] },
              ],
            },
          ],
        },
      },
      ctx,
      'https://os.example.com',
    );
    expect(out.author).toEqual({ name: 'Alex' });
    const s = JSON.stringify(out);
    for (const leak of ['secret-page', 'abc', 'user-1', 'hidden']) expect(s).not.toContain(leak);
    expect(out.createdAt).toBe('2026-12-22T10:00:00.000Z');
  });
});
