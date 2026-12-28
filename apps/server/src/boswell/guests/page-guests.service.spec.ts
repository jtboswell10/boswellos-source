// BoswellOS page sharing (AGPL-3.0).
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PageGuestsService } from './page-guests.service';

const WS = { id: 'ws-1' } as any;
const USER = { id: 'user-1', name: 'Alex', email: 'alex@example.com', role: 'owner' } as any;
const PAGE = { id: 'page-1', workspaceId: 'ws-1', spaceId: 'space-1', title: 'Plan', isBase: false, deletedAt: null };
const GRANT = {
  id: 'grant-1', workspaceId: 'ws-1', pageId: 'page-1', email: 'jane@example.com', name: null, role: 'view',
  linkVersion: 1, createdAt: new Date('2026-12-22'), lastSeenAt: null, invitedByName: 'Alex',
};

function setup(over: { page?: any; sharing?: boolean; canEdit?: boolean } = {}) {
  const page = over.page === undefined ? PAGE : over.page;
  const repo = {
    findGrant: jest.fn(async () => ({ ...GRANT })),
    listLiveGrants: jest.fn(async () => [{ ...GRANT }]),
    upsertGrant: jest.fn(async (a: any) => ({ ...GRANT, email: a.email, role: a.role, name: a.name })),
    updateRole: jest.fn(async () => undefined),
    revoke: jest.fn(async () => undefined),
    bumpLinkVersion: jest.fn(async () => 2),
  };
  const pageRepo = { findById: jest.fn(async () => page) };
  const pageAccess = {
    validateCanEdit: jest.fn(async () => {
      if (over.canEdit === false) throw new ForbiddenException();
      return { hasRestriction: false };
    }),
  };
  const shares = { isSharingAllowed: jest.fn(async () => over.sharing !== false) };
  const auth = { linkFor: jest.fn((id: string, v: number) => `https://os.example.com/guest/${id}/key${v}`) };
  const mail = { sendInvitation: jest.fn(async () => true) };
  const collab = { recheckAccess: jest.fn(async () => undefined) };
  const svc = new PageGuestsService(repo as any, pageRepo as any, pageAccess as any, shares as any, auth as any, mail as any, collab as any);
  return { svc, repo, pageRepo, pageAccess, shares, auth, mail, collab };
}

const add = (over: any = {}) => ({ pageId: 'page-1', contact: 'Jane@Example.com', role: 'comment' as const, sendEmail: true, ...over });

describe('PageGuestsService', () => {
  describe('every call needs the right to edit the page', () => {
    it.each([
      ['list', (s: PageGuestsService) => s.list(USER, WS, 'page-1')],
      ['add', (s: PageGuestsService) => s.add(USER, WS, add())],
      ['update', (s: PageGuestsService) => s.update(USER, WS, { grantId: 'grant-1', role: 'edit' })],
      ['remove', (s: PageGuestsService) => s.remove(USER, WS, 'grant-1')],
      ['link', (s: PageGuestsService) => s.link(USER, WS, 'grant-1')],
      ['newLink', (s: PageGuestsService) => s.newLink(USER, WS, 'grant-1')],
      ['resend', (s: PageGuestsService) => s.resend(USER, WS, 'grant-1')],
    ])('%s', async (_name, call) => {
      const ok = setup();
      await call(ok.svc);
      expect(ok.pageAccess.validateCanEdit).toHaveBeenCalledWith(PAGE, USER);

      const denied = setup({ canEdit: false });
      await expect(call(denied.svc)).rejects.toBeInstanceOf(ForbiddenException);
      expect(denied.repo.upsertGrant).not.toHaveBeenCalled();
      expect(denied.repo.updateRole).not.toHaveBeenCalled();
      expect(denied.repo.revoke).not.toHaveBeenCalled();
      expect(denied.repo.bumpLinkVersion).not.toHaveBeenCalled();
      expect(denied.mail.sendInvitation).not.toHaveBeenCalled();
    });

    it('a page in another workspace, or in the trash, is not found', async () => {
      for (const page of [{ ...PAGE, workspaceId: 'ws-2' }, { ...PAGE, deletedAt: new Date() }, null]) {
        const { svc } = setup({ page });
        await expect(svc.list(USER, WS, 'page-1')).rejects.toBeInstanceOf(NotFoundException);
      }
    });

    it('a grant of another workspace is not found', async () => {
      const { svc, repo } = setup();
      repo.findGrant.mockResolvedValueOnce(null as any);
      await expect(svc.remove(USER, WS, 'grant-9')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('add', () => {
    it('lowercases the address, makes the link and sends the invitation', async () => {
      const { svc, repo, mail } = setup();
      const out = await svc.add(USER, WS, add({ name: 'Jane\r\nBcc: x@y.com' }));
      expect(repo.upsertGrant).toHaveBeenCalledWith({
        workspaceId: 'ws-1', pageId: 'page-1', email: 'jane@example.com', name: 'Jane Bcc: x@y.com', role: 'comment', createdBy: 'user-1',
      });
      expect(out.link).toBe('https://os.example.com/guest/grant-1/key1');
      expect(out.emailed).toBe(true);
      expect(mail.sendInvitation).toHaveBeenCalledWith(expect.objectContaining({ to: 'jane@example.com', inviterName: 'Alex', pageTitle: 'Plan', role: 'comment' }));
      expect(out.guest).toMatchObject({ email: 'jane@example.com', invitedBy: { name: 'Alex' } });
    });

    it('does not email when told not to', async () => {
      const { svc, mail } = setup();
      const out = await svc.add(USER, WS, add({ sendEmail: false }));
      expect(out.emailed).toBe(false);
      expect(mail.sendInvitation).not.toHaveBeenCalled();
    });

    it('refuses a phone number with the TEXTING_NOT_READY code and the exact words', async () => {
      const { svc, repo } = setup();
      const err: any = await svc.add(USER, WS, add({ contact: '+1 (555) 123-4567' })).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getStatus()).toBe(400);
      expect(err.getResponse()).toMatchObject({ code: 'TEXTING_NOT_READY', message: "Texting isn't set up yet. Use an email address for now." });
      expect(repo.upsertGrant).not.toHaveBeenCalled();
    });

    it('refuses a database', async () => {
      const { svc } = setup({ page: { ...PAGE, isBase: true } });
      await expect(svc.add(USER, WS, add())).rejects.toThrow("Databases can't be shared with guests yet.");
    });

    it('refuses when sharing is off for the workspace or space, and says so in list', async () => {
      const { svc, shares } = setup({ sharing: false });
      await expect(svc.add(USER, WS, add())).rejects.toBeInstanceOf(BadRequestException);
      expect(shares.isSharingAllowed).toHaveBeenCalledWith('ws-1', 'space-1');
      const listed = await svc.list(USER, WS, 'page-1');
      expect(listed.canShare).toBe(false);
      expect(listed.reason).toBeTruthy();
    });

    it('refuses something that is not an address', async () => {
      const { svc } = setup();
      for (const contact of ['jane', 'jane@', 'a@b.com\nBcc: c@d.com']) {
        await expect(svc.add(USER, WS, add({ contact }))).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('closes edit connections when an existing guest\'s role changes', async () => {
      const { svc, repo, collab } = setup();
      repo.upsertGrant.mockResolvedValueOnce({ ...GRANT, role: 'comment' } as any);
      await svc.add(USER, WS, add({ contact: 'jane@example.com', role: 'comment' }));
      expect(collab.recheckAccess).toHaveBeenCalledWith({ guestGrantIds: ['grant-1'] });
    });
  });

  describe('changes that take effect now', () => {
    it('a role change rechecks the collaboration connections', async () => {
      const { svc, repo, collab } = setup();
      await svc.update(USER, WS, { grantId: 'grant-1', role: 'view' });
      expect(repo.updateRole).toHaveBeenCalledWith('grant-1', 'view');
      expect(collab.recheckAccess).toHaveBeenCalledWith({ guestGrantIds: ['grant-1'] });
    });
    it('a removal revokes and rechecks', async () => {
      const { svc, repo, collab } = setup();
      await svc.remove(USER, WS, 'grant-1');
      expect(repo.revoke).toHaveBeenCalledWith('grant-1', 'user-1');
      expect(collab.recheckAccess).toHaveBeenCalledWith({ guestGrantIds: ['grant-1'] });
    });
    it('a new link bumps the version, returns the new link and rechecks', async () => {
      const { svc, collab } = setup();
      await expect(svc.newLink(USER, WS, 'grant-1')).resolves.toEqual({ link: 'https://os.example.com/guest/grant-1/key2' });
      expect(collab.recheckAccess).toHaveBeenCalledWith({ guestGrantIds: ['grant-1'] });
    });
    it('"link" does not change anything', async () => {
      const { svc, repo, collab } = setup();
      await expect(svc.link(USER, WS, 'grant-1')).resolves.toEqual({ link: 'https://os.example.com/guest/grant-1/key1' });
      expect(repo.bumpLinkVersion).not.toHaveBeenCalled();
      expect(collab.recheckAccess).not.toHaveBeenCalled();
    });
  });

  describe('contacts', () => {
    const run = async (res: any, user: any = USER) => {
      const { svc } = setup();
      (svc as any).bridge = { callTool: jest.fn(async () => res) };
      process.env.BOSWELL_BRIDGE_URL = 'https://bridge.example.com/mcp';
      process.env.BOSWELL_BRIDGE_KEY = 'k';
      process.env.BOSWELL_CONNECTOR_USERS = 'alex@example.com';
      try {
        return { out: await svc.contacts(user, 'ja'), svc };
      } finally {
        delete process.env.BOSWELL_BRIDGE_URL;
        delete process.env.BOSWELL_BRIDGE_KEY;
        delete process.env.BOSWELL_CONNECTOR_USERS;
      }
    };

    it('is off for anyone the connector gate does not allow', async () => {
      const { svc } = setup();
      (svc as any).bridge = { callTool: jest.fn() };
      expect(await svc.contacts(USER, 'jane')).toEqual({ contacts: [], status: 'off' });
      expect((svc as any).bridge.callTool).not.toHaveBeenCalled();
    });

    it('flattens the bridge answer to name, email and phone', async () => {
      const { out } = await run({
        ok: true,
        contacts: [
          { name: 'Jane Doe', emails: ['Jane@Example.com', 'bad'], phones: ['+15551234567'], account: 'secret-mailbox@x.com' },
          { name: 'Phone Only', emails: [], phones: ['+15559876543'] },
          { name: 'Nothing', emails: [], phones: [] },
        ],
        needs_permission: [],
      });
      expect(out.status).toBe('ready');
      expect(out.contacts).toEqual([
        { name: 'Jane Doe', email: 'jane@example.com', phone: '+15551234567' },
        { name: 'Phone Only', phone: '+15559876543' },
      ]);
      expect(JSON.stringify(out)).not.toContain('secret-mailbox');
    });

    it('reports needs_permission, and remembers it for the list', async () => {
      const { out, svc } = await run({ ok: true, contacts: [], needs_permission: ['work@x.com'] });
      expect(out.status).toBe('needs_permission');
      expect((svc as any).needsPermissionAt).toBeGreaterThan(0);
    });

    it('says off when the bridge fails', async () => {
      const { svc } = setup();
      (svc as any).bridge = { callTool: jest.fn(async () => { throw new Error('down'); }) };
      process.env.BOSWELL_BRIDGE_URL = 'https://bridge.example.com/mcp';
      process.env.BOSWELL_BRIDGE_KEY = 'k';
      process.env.BOSWELL_CONNECTOR_USERS = 'alex@example.com';
      try {
        expect(await svc.contacts(USER, 'jane')).toEqual({ contacts: [], status: 'off' });
      } finally {
        delete process.env.BOSWELL_BRIDGE_URL;
        delete process.env.BOSWELL_BRIDGE_KEY;
        delete process.env.BOSWELL_CONNECTOR_USERS;
      }
    });
  });
});
