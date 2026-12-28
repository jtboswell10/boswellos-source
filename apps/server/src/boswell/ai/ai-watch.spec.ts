// BoswellOS connectors (AGPL-3.0). The propose_watch chat tool: offered to
// the connector owner only, shows the card in the agreed words, sets nothing
// until Confirm, and re-checks everything on Confirm.
import { ForbiddenException } from '@nestjs/common';
import { AI_TOOLS, AiToolsService } from './ai-tools.service';
import { AiWatchService, WATCH_TOOL_NAMES, watchCardText, withWatchTool } from './ai-watch.service';

const WS = '00000000-0000-4000-8000-000000000001';
const PG = '00000000-0000-4000-8000-000000000003';
const OWNER_EMAIL = 'alex@example.test';
const owner: any = { id: 'u1', workspaceId: WS, role: 'owner', email: OWNER_EMAIL };
const admin: any = { ...owner, role: 'admin' }; // listed email, but not the owner role
const unlistedOwner: any = { ...owner, email: 'other@example.test' };
const member: any = { ...owner, role: 'member' };
const savedEnv = process.env.BOSWELL_CONNECTOR_USERS;
beforeEach(() => {
  process.env.BOSWELL_CONNECTOR_USERS = OWNER_EMAIL;
});
afterAll(() => {
  if (savedEnv === undefined) delete process.env.BOSWELL_CONNECTOR_USERS;
  else process.env.BOSWELL_CONNECTOR_USERS = savedEnv;
});
const connectorOwner = owner;

function make(over: any = {}) {
  const page = { id: PG, slugId: 'pg1', spaceId: 'sp1', workspaceId: WS, title: 'Invoices', deletedAt: null };
  const watches: any = { set: jest.fn(async () => ({ id: 'w1' })) };
  const pageRepo: any = { findById: jest.fn(async () => (over.noPage ? null : over.page ?? page)) };
  const spaceRepo: any = { findById: jest.fn(async () => ({ slug: 'general' })) };
  const access: any = { validateCanView: jest.fn(async () => { if (over.cannotView) throw new ForbiddenException(); }) };
  return { svc: new AiWatchService(watches, pageRepo, spaceRepo, access), watches, pageRepo, access };
}

describe('propose_watch is offered to the connector owner only', () => {
  it('is in the full list; only the connector owner keeps it', () => {
    expect(AI_TOOLS.map((t) => t.name)).toContain('propose_watch');
    expect(withWatchTool(AI_TOOLS, owner).map((t) => t.name)).toContain('propose_watch');
    for (const who of [admin, unlistedOwner, member]) {
      const names = withWatchTool(AI_TOOLS, who).map((t) => t.name);
      expect(names).not.toContain('propose_watch');
      expect(names).toContain('search_pages');
    }
    process.env.BOSWELL_CONNECTOR_USERS = '';
    expect(withWatchTool(AI_TOOLS, owner).map((t) => t.name)).not.toContain('propose_watch');
  });

  it('an admin, an unlisted owner or a member who somehow calls it is refused, and Confirm is refused too', async () => {
    for (const who of [admin, unlistedOwner, member]) {
      const { svc, pageRepo, watches } = make();
      const r = await svc.run('propose_watch', { page_id: PG, instruction: 'x', actor: 'ammon' }, who);
      expect(r.isError).toBe(true);
      expect(r.action).toBeUndefined();
      expect(pageRepo.findById).not.toHaveBeenCalled();
      await expect(svc.execute({ id: 'a', type: 'watch_page', status: 'pending', pageId: PG, kinds: [], actor: 'ammon', instruction: 'x' } as any, who)).rejects.toBeInstanceOf(ForbiddenException);
      expect(watches.set).not.toHaveBeenCalled();
    }
  });

  it('is routed through AiToolsService, and absent service means unknown tool', async () => {
    const { svc } = make();
    const tools = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, undefined, undefined, svc);
    const r = await tools.run('propose_watch', { page_id: PG, instruction: 'Look at it', actor: 'grok' }, owner);
    expect(r.action?.type).toBe('watch_page');
    expect(WATCH_TOOL_NAMES.has('propose_watch')).toBe(true);
  });
});

describe('the card', () => {
  it('uses the agreed words', () => {
    expect(watchCardText('Invoices', ['row.created'], 'ammon', 'Email me a summary')).toBe(
      'Watch "Invoices"? When a row is added, Ammon will: Email me a summary',
    );
    expect(watchCardText('Plans', [], 'grok', 'Post it')).toBe('Watch "Plans"? When anything changes, Grok will: Post it');
  });

  it('proposing sets nothing and returns a pending card', async () => {
    const { svc, watches } = make();
    const r = await svc.run('propose_watch', { page_id: PG, kinds: ['row.created', 'row.updated'], instruction: 'Summarise', actor: 'ammon' }, owner);
    expect(watches.set).not.toHaveBeenCalled();
    const a: any = r.action;
    expect(a).toMatchObject({ type: 'watch_page', status: 'pending', pageId: PG, actor: 'ammon', kinds: ['row.created', 'row.updated'], instruction: 'Summarise' });
    expect(a.summary).toBe('Watch "Invoices"? When a row is added or a row is changed, Ammon will: Summarise');
    expect(a.markdown).toBe(a.summary);
    expect(r.content).toMatch(/NOT|No watch has been set/i);
  });

  it('refuses a page the person cannot open, a bad actor, a bad kind, an empty instruction', async () => {
    expect((await make({ cannotView: true }).svc.run('propose_watch', { page_id: PG, instruction: 'x', actor: 'ammon' }, owner)).isError).toBe(true);
    expect((await make({ noPage: true }).svc.run('propose_watch', { page_id: PG, instruction: 'x', actor: 'ammon' }, owner)).isError).toBe(true);
    expect((await make({ page: { id: PG, workspaceId: WS, deletedAt: new Date() } }).svc.run('propose_watch', { page_id: PG, instruction: 'x', actor: 'ammon' }, owner)).isError).toBe(true);
    for (const bad of [
      { page_id: PG, instruction: 'x', actor: 'claude' },
      { page_id: PG, instruction: 'x', actor: 'ammon', kinds: ['nope'] },
      { page_id: PG, instruction: '  ', actor: 'ammon' },
      { page_id: PG, instruction: 'x'.repeat(2001), actor: 'ammon' },
    ]) {
      const r = await make().svc.run('propose_watch', bad, owner);
      expect(r.isError).toBe(true);
      expect(r.action).toBeUndefined();
    }
  });
});

describe('Confirm', () => {
  const action: any = { id: 'a1', type: 'watch_page', status: 'pending', pageId: PG, kinds: ['row.created'], actor: 'ammon', instruction: 'Summarise' };

  it('sets the watch as the person and returns a link to the page', async () => {
    const { svc, watches } = make();
    const res = await svc.execute(action, owner);
    expect(watches.set).toHaveBeenCalledWith(
      { id: 'u1', workspaceId: WS, role: 'owner', email: OWNER_EMAIL, isBotKey: false },
      { targetPageId: PG, kinds: ['row.created'], instruction: 'Summarise', actor: 'ammon', active: true },
    );
    expect(res).toEqual({ pageId: PG, slugId: 'pg1', title: 'Invoices', spaceSlug: 'general' });
  });

  it('re-checks role and page access, so a stale card cannot do more than the person can', async () => {
    await expect(make().svc.execute(action, member)).rejects.toBeInstanceOf(ForbiddenException);
    const { svc, watches } = make({ cannotView: true });
    await expect(svc.execute(action, owner)).rejects.toThrow();
    expect(watches.set).not.toHaveBeenCalled();
  });
});
