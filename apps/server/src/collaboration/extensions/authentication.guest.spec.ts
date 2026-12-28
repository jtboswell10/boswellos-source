// BoswellOS page sharing (AGPL-3.0). The guest branch of collaboration sign-in.
import { Forbidden } from '@hocuspocus/common';
import { UnauthorizedException } from '@nestjs/common';
import { AuthenticationExtension } from './authentication.extension';
import { CollabAccessService } from '../services/collab-access.service';
import { JwtType } from '../../core/auth/dto/jwt-payload';

const WS = '0192a0b4-0000-7000-8000-0000000000aa';
const PAGE = '0192a0b4-0000-7000-8000-000000000010';
const OTHER_PAGE = '0192a0b4-0000-7000-8000-000000000011';
const GRANT = '0192a0b4-0000-7000-8000-000000000001';
const SESSION = '0192a0b4-0000-7000-8000-000000000002';

const guestToken = { sessionId: SESSION, grantId: GRANT, pageId: PAGE, workspaceId: WS, type: 'guest_collab' };

async function setup(opts: { guestOk?: boolean; token?: any; userToken?: any } = {}) {
  const verifyJwt = jest.fn(async (_t: string, type: string) => {
    if (type === JwtType.COLLAB && opts.userToken) return opts.userToken;
    if (type === JwtType.GUEST_COLLAB && opts.token !== null) return opts.token ?? guestToken;
    throw new Error('wrong type');
  });
  const guestAccess = {
    checkCollabGuest: jest.fn(async () => (opts.guestOk === false ? null : { name: 'Jane Guest' })),
  };
  const userRepo = { findById: jest.fn() };
  const pageRepo = { findById: jest.fn(), getPageAndDescendants: jest.fn(async (id: string) => [{ id }]), getPageIdsInSpaces: jest.fn(async () => []) };
  const subscriber = { on: jest.fn(), subscribe: jest.fn(async () => undefined), disconnect: jest.fn() };
  const extension = new AuthenticationExtension(
    { verifyJwt } as any,
    userRepo as any,
    pageRepo as any,
    { getUserSpaceRoles: jest.fn() } as any,
    { canUserEditPage: jest.fn() } as any,
    { getOrThrow: () => ({ duplicate: () => subscriber }) } as any,
    guestAccess as any,
  );
  return { extension, guestAccess, userRepo, pageRepo, verifyJwt, subscriber };
}

const auth = (documentName: string, extra: any = {}) =>
  ({ documentName, token: 'tok', connectionConfig: { readOnly: false }, ...extra }) as any;

describe('collaboration sign-in for a guest', () => {
  it('accepts a live edit-role guest for its own page, with a context that has no user', async () => {
    const { extension, guestAccess, userRepo } = await setup();
    const data = auth(`page.${PAGE}`);
    const context = await extension.onAuthenticate(data);
    expect(context).toEqual({ guest: { grantId: GRANT, sessionId: SESSION, pageId: PAGE, workspaceId: WS, name: 'Jane Guest' } });
    expect(context).not.toHaveProperty('user');
    expect(guestAccess.checkCollabGuest).toHaveBeenCalledWith({ sessionId: SESSION, grantId: GRANT, pageId: PAGE, workspaceId: WS });
    expect(userRepo.findById).not.toHaveBeenCalled();
    expect(data.connectionConfig.readOnly).toBe(false);
  });

  it('refuses any other page, even one in the same workspace', async () => {
    const { extension } = await setup();
    await expect(extension.onAuthenticate(auth(`page.${OTHER_PAGE}`))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a document name that is not exactly page.<id>', async () => {
    const { extension } = await setup();
    for (const name of [`page.${PAGE.toUpperCase()}`, `page.${PAGE}.extra`, PAGE, `base.${PAGE}`]) {
      await expect(extension.onAuthenticate(auth(name))).rejects.toThrow();
    }
  });

  it('refuses when the live check says no (revoked, role not edit, session ended, page gone)', async () => {
    const { extension } = await setup({ guestOk: false });
    await expect(extension.onAuthenticate(auth(`page.${PAGE}`))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a token that is neither a user token nor a guest token', async () => {
    const { extension } = await setup({ token: null });
    await expect(extension.onAuthenticate(auth(`page.${PAGE}`))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a user token still takes the user path', async () => {
    const { extension, userRepo, guestAccess } = await setup({ userToken: { sub: 'u1', workspaceId: WS } });
    userRepo.findById.mockResolvedValue(null);
    await expect(extension.onAuthenticate(auth(`page.${PAGE}`))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(userRepo.findById).toHaveBeenCalled();
    expect(guestAccess.checkCollabGuest).not.toHaveBeenCalled();
  });
});

describe('collaboration recheck for guests', () => {
  const guestConnection = (grantId = GRANT, pageId = PAGE) => ({
    context: { guest: { grantId, sessionId: SESSION, pageId, workspaceId: WS, name: 'Jane' } },
    readOnly: false,
    close: jest.fn(),
    sendStateless: jest.fn(),
  });
  const userConnection = () => ({
    context: { user: { id: 'u1', workspaceId: WS } },
    readOnly: false,
    close: jest.fn(),
    sendStateless: jest.fn(),
  });

  async function withConnections(conns: any[], guestOk: boolean) {
    const s = await setup({ guestOk });
    await s.extension.onConfigure({
      instance: { documents: new Map([[`page.${PAGE}`, { name: `page.${PAGE}`, getConnections: () => conns }]]) },
    } as any);
    return s;
  }

  it('closes the guest connection of a revoked grant or a new link, and only that grant', async () => {
    const mine = guestConnection(GRANT);
    const other = guestConnection('0192a0b4-0000-7000-8000-000000000099');
    const { extension } = await withConnections([mine, other], false);
    await extension.recheckAccess({ guestGrantIds: [GRANT] });
    expect(mine.close).toHaveBeenCalledWith(Forbidden);
    expect(mine.readOnly).toBe(true);
    expect(mine.sendStateless).toHaveBeenCalledWith(JSON.stringify({ type: 'page.permissions', access: 'none' }));
    expect(other.close).not.toHaveBeenCalled();
  });

  it('leaves a guest alone when the live check still passes (nothing changed)', async () => {
    const mine = guestConnection();
    const { extension } = await withConnections([mine], true);
    await extension.recheckAccess({ guestGrantIds: [GRANT] });
    expect(mine.close).not.toHaveBeenCalled();
  });

  it('closes a guest whose role is no longer edit (the live check asks for edit)', async () => {
    const mine = guestConnection();
    const { extension, guestAccess } = await withConnections([mine], false);
    await extension.recheckAccess({ guestGrantIds: [GRANT] });
    expect(guestAccess.checkCollabGuest).toHaveBeenCalledWith({ sessionId: SESSION, grantId: GRANT, pageId: PAGE, workspaceId: WS });
    expect(mine.close).toHaveBeenCalled();
  });

  it('a recheck for users does not touch a guest, and a guest recheck does not touch users', async () => {
    const guest = guestConnection();
    const user = userConnection();
    const { extension, userRepo } = await withConnections([guest, user], false);
    await extension.recheckAccess({ userIds: ['u1'] });
    expect(guest.close).not.toHaveBeenCalled();
    userRepo.findById.mockClear();
    user.close.mockClear();
    await extension.recheckAccess({ guestGrantIds: [GRANT] });
    expect(userRepo.findById).not.toHaveBeenCalled();
    expect(user.close).not.toHaveBeenCalled();
  });

  it('the timer ends a guest whose session ran out, and leaves members alone', async () => {
    const guest = guestConnection();
    const user = userConnection();
    const { extension, userRepo } = await withConnections([guest, user], false);
    await extension.recheckAllGuests();
    expect(guest.close).toHaveBeenCalledWith(Forbidden);
    expect(user.close).not.toHaveBeenCalled();
    expect(userRepo.findById).not.toHaveBeenCalled();
    await extension.onDestroy();
  });

  it('a page recheck (trashed, moved) also looks at its guests', async () => {
    const mine = guestConnection();
    const { extension } = await withConnections([mine], false);
    await extension.recheckAccess({ pageIds: [PAGE] });
    expect(mine.close).toHaveBeenCalled();
  });
});

describe('CollabAccessService with guest grants', () => {
  it('publishes a recheck that names only grant ids', async () => {
    const publish = jest.fn(async () => 1);
    const svc = new CollabAccessService({ getOrThrow: () => ({ publish }) } as any);
    await svc.recheckAccess({ guestGrantIds: [GRANT] });
    expect(publish).toHaveBeenCalledWith(expect.any(String), JSON.stringify({ guestGrantIds: [GRANT] }));
  });
  it('still skips an empty recheck', async () => {
    const publish = jest.fn();
    await new CollabAccessService({ getOrThrow: () => ({ publish }) } as any).recheckAccess({ guestGrantIds: [] });
    expect(publish).not.toHaveBeenCalled();
  });
});
