// BoswellOS connectors (AGPL-3.0). Watch rules: who may manage them, what is valid.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { WatchesService, canManageWatches, canWriteWatch } from './watches.service';
import { ChangeAccess } from './change-access.service';
import { ChangeValidationError, cleanKinds, kindsInWords, validateWatchInput } from './changes.types';

const WS = '00000000-0000-4000-8000-000000000001';
const SP = '00000000-0000-4000-8000-000000000002';
const PG = '00000000-0000-4000-8000-000000000003';
const W1 = '00000000-0000-4000-8000-0000000000d1';

const OWNER_EMAIL = 'alex@example.test';
// the connector owner: owner role, email on the list
const owner = { id: 'u-owner', workspaceId: WS, role: 'owner', email: OWNER_EMAIL };
// an owner whose email is not on the list
const otherOwner = { id: 'u-owner2', workspaceId: WS, role: 'owner', email: 'someone@example.test' };
const admin = { id: 'u-admin', workspaceId: WS, role: 'admin', email: OWNER_EMAIL };
const member = { id: 'u-member', workspaceId: WS, role: 'member', email: 'm@example.test' };
const botKey = { id: 'u-bot', workspaceId: WS, role: 'member', email: 'bot@example.test', isBotKey: true };
// an API key whose user happens to be the listed owner is still just a key
const ownerKey = { ...owner, isBotKey: true };

const savedEnv = process.env.BOSWELL_CONNECTOR_USERS;
beforeEach(() => {
  process.env.BOSWELL_CONNECTOR_USERS = ` ${OWNER_EMAIL.toUpperCase()} , other@example.test `;
});
afterAll(() => {
  if (savedEnv === undefined) delete process.env.BOSWELL_CONNECTOR_USERS;
  else process.env.BOSWELL_CONNECTOR_USERS = savedEnv;
});

function make(over: any = {}) {
  const watch = { id: W1, targetPageId: PG, kinds: [], instruction: 'x', actor: over.existingActor ?? 'ammon', active: true, lastSeq: 5 };
  const store: any = {
    pageBriefs: jest.fn(async () => over.pages ?? [{ id: PG, spaceId: SP, workspaceId: WS, deletedAt: null }]),
    listWatches: jest.fn(async () => [watch]),
    getWatch: jest.fn(async () => over.noWatch ? null : watch),
    countWatches: jest.fn(async () => over.count ?? 0),
    maxSeq: jest.fn(async () => over.maxSeq ?? 100),
    insertWatch: jest.fn(async () => W1),
    updateWatch: jest.fn(async () => true),
    setWatchActive: jest.fn(async () => !over.noWatch),
    ackWatch: jest.fn(async () => !over.noWatch),
  };
  const perms: any = { filterAccessiblePageIds: jest.fn(async (o: any) => (over.cannotView ? [] : o.pageIds)) };
  const spaceMembers: any = { getUserSpaceIds: jest.fn(async () => over.spaces ?? [SP]) };
  return { svc: new WatchesService(store, new ChangeAccess(spaceMembers, perms)), store };
}

const good = { targetPageId: PG, instruction: 'Tell Sam', actor: 'ammon', kinds: ['row.created'] };

describe('who may manage watches', () => {
  it('only the connector owner (owner role + email on the list) and the bot key', () => {
    expect(canManageWatches(owner)).toBe(true);
    expect(canManageWatches(botKey)).toBe(true);
    expect(canManageWatches(otherOwner)).toBe(false); // owner, not on the list
    expect(canManageWatches(admin)).toBe(false); // on the list but not the owner role
    expect(canManageWatches(member)).toBe(false);
    expect(canManageWatches({})).toBe(false);
    expect(canManageWatches({ role: 'owner', email: null })).toBe(false);
  });

  it('an empty or unset list means nobody, and the list is trimmed and case-insensitive', () => {
    process.env.BOSWELL_CONNECTOR_USERS = '';
    expect(canManageWatches(owner)).toBe(false);
    delete process.env.BOSWELL_CONNECTOR_USERS;
    expect(canManageWatches(owner)).toBe(false);
    process.env.BOSWELL_CONNECTOR_USERS = ' , ,';
    expect(canManageWatches(owner)).toBe(false);
    process.env.BOSWELL_CONNECTOR_USERS = 'ALEX@Example.Test';
    expect(canManageWatches(owner)).toBe(true);
  });

  it('who may write a watch for which actor', () => {
    expect(canWriteWatch(owner, 'ammon')).toBe(true);
    expect(canWriteWatch(owner, 'grok')).toBe(true);
    expect(canWriteWatch(botKey, 'grok')).toBe(true);
    expect(canWriteWatch(botKey, 'ammon')).toBe(false);
    expect(canWriteWatch(ownerKey, 'ammon')).toBe(false); // a key is never the connector owner
    expect(canWriteWatch(admin, 'grok')).toBe(false);
    expect(canWriteWatch(otherOwner, 'grok')).toBe(false);
  });

  it('admins, unlisted owners and members are refused on every route and nothing is read or written', async () => {
    for (const who of [admin, otherOwner, member]) {
      const { svc, store } = make();
      await expect(svc.list(who)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.set(who, good)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.remove(who, W1)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.ack(who, W1, 3)).rejects.toBeInstanceOf(ForbiddenException);
      for (const fn of Object.values(store)) expect(fn).not.toHaveBeenCalled();
    }
  });

  it('the connector owner and the bot key can list everything, with who set each watch', async () => {
    for (const who of [owner, botKey]) {
      const { svc, store } = make();
      expect(await svc.list(who)).toHaveLength(1);
      expect(store.listWatches).toHaveBeenCalledWith(WS);
    }
  });
});

describe('the Ammon rules', () => {
  const asAmmon = { ...good, actor: 'ammon' };
  const asGrok = { ...good, actor: 'grok' };

  it('the connector owner can create, change and remove Ammon watches', async () => {
    const a = make();
    await a.svc.set(owner, asAmmon);
    expect(a.store.insertWatch).toHaveBeenCalledWith(expect.objectContaining({ actor: 'ammon', createdBy: 'u-owner' }));
    const b = make({ existingActor: 'ammon' });
    await b.svc.set(owner, { ...asAmmon, id: W1, active: false });
    expect(b.store.updateWatch).toHaveBeenCalled();
    await make({ existingActor: 'ammon' }).svc.remove(owner, W1);
  });

  it('an API key can never create an Ammon watch', async () => {
    const { svc, store } = make();
    await expect(svc.set(botKey, asAmmon)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.set(ownerKey, asAmmon)).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.insertWatch).not.toHaveBeenCalled();
  });

  it('an API key can create, change and remove Grok watches', async () => {
    const a = make();
    await a.svc.set(botKey, asGrok);
    expect(a.store.insertWatch).toHaveBeenCalledWith(expect.objectContaining({ actor: 'grok', createdBy: 'u-bot' }));
    const b = make({ existingActor: 'grok' });
    await b.svc.set(botKey, { ...asGrok, id: W1, instruction: 'new words' });
    expect(b.store.updateWatch).toHaveBeenCalled();
    const c = make({ existingActor: 'grok' });
    await c.svc.remove(botKey, W1);
    expect(c.store.setWatchActive).toHaveBeenCalledWith(WS, W1, false);
  });

  it('an API key cannot flip a Grok watch to Ammon', async () => {
    const { svc, store } = make({ existingActor: 'grok' });
    await expect(svc.set(botKey, { ...asAmmon, id: W1 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.updateWatch).not.toHaveBeenCalled();
  });

  it('an API key cannot edit, re-activate or remove an existing Ammon watch (the existing row counts)', async () => {
    const a = make({ existingActor: 'ammon' });
    await expect(a.svc.set(botKey, { ...asGrok, id: W1 })).rejects.toBeInstanceOf(ForbiddenException); // taking it over
    await expect(a.svc.set(botKey, { ...asGrok, id: W1, active: true })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(a.svc.remove(botKey, W1)).rejects.toBeInstanceOf(ForbiddenException);
    expect(a.store.updateWatch).not.toHaveBeenCalled();
    expect(a.store.setWatchActive).not.toHaveBeenCalled();
  });

  it('an API key may acknowledge any watch, Ammon\'s included', async () => {
    const { svc, store } = make({ existingActor: 'ammon' });
    await svc.ack(botKey, W1, 10);
    expect(store.ackWatch).toHaveBeenCalledWith(WS, W1, 10);
  });

  it('an admin cannot take over or remove anyone\'s watch', async () => {
    const { svc, store } = make({ existingActor: 'grok' });
    await expect(svc.set(admin, { ...good, actor: 'grok', id: W1 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.remove(admin, W1)).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.updateWatch).not.toHaveBeenCalled();
  });
});

describe('set', () => {
  it('creates a watch that starts from the newest change, so it ignores history', async () => {
    const { svc, store } = make({ maxSeq: 77 });
    await svc.set(owner, good);
    expect(store.insertWatch).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WS, targetPageId: PG, kinds: ['row.created'], instruction: 'Tell Sam', actor: 'ammon', active: true, lastSeq: 77, createdBy: 'u-owner',
    }));
  });

  it('with an id it changes that watch and leaves last_seq alone', async () => {
    const { svc, store } = make();
    await svc.set(owner, { ...good, id: W1, active: false });
    expect(store.updateWatch).toHaveBeenCalledWith(WS, W1, expect.objectContaining({ active: false }));
    expect(store.insertWatch).not.toHaveBeenCalled();
  });

  it('an id that is not in this workspace is 404', async () => {
    const { svc } = make({ noWatch: true });
    await expect(svc.set(owner, { ...good, id: W1 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a page the caller cannot view, a trashed page, another workspace, a missing page', async () => {
    await expect(make({ cannotView: true }).svc.set(owner, good)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ spaces: [] }).svc.set(owner, good)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ pages: [{ id: PG, spaceId: SP, workspaceId: WS, deletedAt: new Date() }] }).svc.set(owner, good)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ pages: [{ id: PG, spaceId: SP, workspaceId: 'other', deletedAt: null }] }).svc.set(owner, good)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ pages: [] }).svc.set(owner, good)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('caps the number of watches', async () => {
    const { svc, store } = make({ count: 200 });
    await expect(svc.set(owner, good)).rejects.toBeInstanceOf(BadRequestException);
    expect(store.insertWatch).not.toHaveBeenCalled();
  });

  it('turns validation errors into 400', async () => {
    const { svc } = make();
    for (const bad of [
      { ...good, actor: 'claude' },
      { ...good, instruction: '   ' },
      { ...good, instruction: 'x'.repeat(2001) },
      { ...good, kinds: ['page.exploded'] },
      { ...good, kinds: 'row.created' },
      { ...good, targetPageId: 'nope' },
      { ...good, id: 'nope' },
      { ...good, active: 'yes' },
      null,
    ]) {
      await expect(svc.set(owner, bad)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('validateWatchInput', () => {
  it('normalises: lowercases ids, trims, defaults active true, kinds de-duplicated', () => {
    const v = validateWatchInput({ targetPageId: PG.toUpperCase(), instruction: '  hi  ', actor: 'grok', kinds: ['row.created', 'row.created', 'page.moved'] });
    expect(v).toEqual({ id: undefined, targetPageId: PG, kinds: ['row.created', 'page.moved'], instruction: 'hi', actor: 'grok', active: true });
  });
  it('no kinds means every kind (empty list)', () => {
    expect(cleanKinds(undefined)).toEqual([]);
    expect(cleanKinds([])).toEqual([]);
    expect(() => cleanKinds(['x'])).toThrow(ChangeValidationError);
  });
  it('says the kinds in plain words for cards', () => {
    expect(kindsInWords([])).toBe('anything changes');
    expect(kindsInWords(['row.created'])).toBe('a row is added');
    expect(kindsInWords(['row.created', 'row.updated', 'row.deleted'])).toBe('a row is added, a row is changed or a row is deleted');
  });
});

describe('remove and ack', () => {
  it('remove only switches the watch off', async () => {
    const { svc, store } = make();
    await svc.remove(owner, W1);
    expect(store.setWatchActive).toHaveBeenCalledWith(WS, W1, false);
    expect(Object.keys(store).some((k) => /delete|remove/i.test(k))).toBe(false);
  });

  it('remove of an unknown watch is 404', async () => {
    await expect(make({ noWatch: true }).svc.remove(owner, W1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ack moves last_seq up to a change that exists, never beyond the newest', async () => {
    const { svc, store } = make({ maxSeq: 100 });
    await svc.ack(botKey, W1, 100);
    expect(store.ackWatch).toHaveBeenCalledWith(WS, W1, 100);
    await expect(svc.ack(botKey, W1, 101)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.ack(botKey, W1, -1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.ack(botKey, W1, 1.5)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.ack(botKey, W1, '5' as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(store.ackWatch).toHaveBeenCalledTimes(1);
  });
});
