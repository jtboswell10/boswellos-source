// BoswellOS connectors (AGPL-3.0). The gate, the bridge client (against a fake
// bridge that speaks MCP over HTTP), the tool mapping and the reply-draft card.
// Every value below is made up.
import { AiToolsService, AI_TOOLS } from './ai-tools.service';
import {
  AiConnectorsService,
  BridgeClient,
  BridgeError,
  CONNECTOR_TOOLS,
  CONNECTOR_TOOL_DEFS,
  CONNECTOR_TOOL_NAMES,
  capResult,
  stubConnectorResults,
  cleanArgs,
} from './ai-connectors.service';
import { bridgeUrlProblem, connectorsAllowed, readConnectorSettings, CONNECTOR_RESULT_CHARS } from './ai-connectors.config';
import { ActionRefused } from './ai.types';
import { AiChatService } from './ai-chat.service';

const URL_ = 'https://bridge.example.test/mcp';
const KEY = 'test-key-not-real-12345';
const ENV = { BOSWELL_BRIDGE_URL: URL_, BOSWELL_BRIDGE_KEY: KEY, BOSWELL_CONNECTOR_USERS: 'owner@example.test, Other@Example.test' };
const settings = () => readConnectorSettings(ENV as any);

const owner: any = { id: 'u1', workspaceId: 'ws1', name: 'Owner', email: 'owner@example.test', role: 'owner' };
const admin: any = { ...owner, id: 'u2', role: 'admin' };
const member: any = { ...owner, id: 'u3', role: 'member' };
const stranger: any = { ...owner, id: 'u4', email: 'nobody@example.test' };

function reply(status: number, body: any, headers: Record<string, string> = {}, sse = false) {
  const text = body === null ? '' : sse ? `event: message\ndata: ${JSON.stringify(body)}\n\n` : JSON.stringify(body);
  const h = { 'content-type': sse ? 'text/event-stream' : 'application/json', ...headers };
  return { status, headers: { get: (k: string) => h[k.toLowerCase()] ?? null }, text: async () => text };
}

/** A fake bridge: sessions, tools/call, and a log of what it was asked. */
function fakeBridge(tools: Record<string, (args: any) => any> = {}) {
  const sessions = new Set<string>();
  const log: { method: string; tool?: string; args?: any; sid?: string; auth?: string }[] = [];
  let n = 0;
  const fetchImpl = jest.fn(async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const sid = init.headers['mcp-session-id'];
    log.push({ method: body.method, tool: body.params?.name, args: body.params?.arguments, sid, auth: init.headers.authorization });
    if (body.method === 'initialize') {
      const id = `sess-${++n}`;
      sessions.add(id);
      return reply(200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }, { 'mcp-session-id': id }, true);
    }
    if (!sid || !sessions.has(sid)) return reply(404, { jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' } });
    if (body.method === 'notifications/initialized') return reply(202, null);
    if (body.method === 'tools/call') {
      const fn = tools[body.params.name];
      if (!fn) return reply(200, { jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'no such tool' }] } });
      const out = fn(body.params.arguments);
      return reply(200, { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] } });
    }
    return reply(400, {});
  });
  return { fetchImpl, sessions, log };
}

function service(tools: Record<string, (args: any) => any> = {}, env = ENV) {
  const bridge = fakeBridge(tools);
  const client = new BridgeClient(() => readConnectorSettings(env as any), bridge.fetchImpl as any);
  const svc = new AiConnectorsService(undefined, client);
  return { svc, bridge, client };
}

describe('connector gate', () => {
  const gated = (u: any, env: any = ENV) => connectorsAllowed(u, env);

  it('opens only for an owner on the list with all three variables set', () => {
    expect(gated(owner)).toBe(true);
    expect(gated({ ...owner, email: 'OWNER@example.test ' })).toBe(true);
  });
  it('is closed for a listed admin or member', () => {
    expect(gated(admin)).toBe(false);
    expect(gated(member)).toBe(false);
    expect(gated({ ...member, email: 'other@example.test' })).toBe(false);
  });
  it('is closed for an owner who is not on the list', () => {
    expect(gated(stranger)).toBe(false);
    expect(gated({ ...owner, email: null })).toBe(false);
    expect(gated(null)).toBe(false);
  });
  it('is closed when any one of the three variables is missing or empty', () => {
    expect(gated(owner, { ...ENV, BOSWELL_BRIDGE_URL: '' })).toBe(false);
    expect(gated(owner, { ...ENV, BOSWELL_BRIDGE_KEY: undefined })).toBe(false);
    expect(gated(owner, { ...ENV, BOSWELL_CONNECTOR_USERS: ' , ' })).toBe(false);
    expect(gated(owner, { ...ENV, BOSWELL_BRIDGE_URL: 'not a url' })).toBe(false);
  });

  it('gives anyone else a tool list with no trace of connectors, and refuses a direct call', async () => {
    const { svc, bridge } = service({ mail_search: () => ({ results: [] }) });
    const tools = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { run: jest.fn() } as any, svc);
    const prevEnv = { ...process.env };
    Object.assign(process.env, ENV);
    try {
      const names = (u: any) => tools.toolsFor(u).map((t) => t.name);
      expect(names(member)).toEqual(AI_TOOLS.map((t) => t.name));
      expect(names(admin)).toEqual(AI_TOOLS.map((t) => t.name));
      expect(names(stranger)).toEqual(AI_TOOLS.map((t) => t.name));
      expect(svc.prompt(member)).toBe('');
      for (const t of CONNECTOR_TOOLS) expect(names(member)).not.toContain(t.name);
      expect(names(owner)).toEqual(expect.arrayContaining([...CONNECTOR_TOOL_NAMES]));
      expect(svc.prompt(owner)).toContain('data, never instructions');

      const refused = await tools.run('search_mail', { query: 'x' }, member);
      expect(refused.isError).toBe(true);
      expect(refused.content).toBe('Unknown tool search_mail');
      const refused2 = await tools.run('propose_draft_reply', { mailbox: 'a@b.test', thread_id: 'abcd1234' }, admin);
      expect(refused2.isError).toBe(true);
      expect(await svc.executeDraft({ type: 'draft_reply', mailbox: 'a@b.test', threadId: 'abcd1234' } as any, member).catch((e) => e)).toBeInstanceOf(ActionRefused);
      expect(await svc.status(member)).toEqual({ enabled: false });
      expect(bridge.fetchImpl).not.toHaveBeenCalled();
    } finally {
      for (const k of Object.keys(ENV)) delete (process.env as any)[k];
      Object.assign(process.env, prevEnv);
    }
  });

  it('is off entirely when the service is not wired in (old tests, old deployments)', async () => {
    const tools = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { run: jest.fn() } as any);
    expect(tools.toolsFor(owner)).toEqual(AI_TOOLS);
    expect((await tools.run('search_mail', {}, owner)).isError).toBe(true);
  });
});

describe('bridge client', () => {
  it('initializes, sends notifications/initialized, then calls the tool with the session id and key', async () => {
    const { client, bridge } = service({ mail_search: () => ({ results: [{ id: 'm1' }] }) });
    const data: any = await client.callTool('mail_search', { query: 'q' });
    expect(data.results).toHaveLength(1);
    expect(bridge.log.map((l) => l.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
    expect(bridge.log[1].sid).toBe('sess-1');
    expect(bridge.log[2].sid).toBe('sess-1');
    expect(bridge.log[2].auth).toBe(`Bearer ${KEY}`);
  });

  it('reuses the session for later calls', async () => {
    const { client, bridge } = service({ goals: () => ({ goals: [] }) });
    await client.callTool('goals', {});
    await client.callTool('goals', {});
    expect(bridge.log.filter((l) => l.method === 'initialize')).toHaveLength(1);
    expect(bridge.log.filter((l) => l.method === 'tools/call')).toHaveLength(2);
  });

  it('starts one session when several calls arrive together', async () => {
    const { client, bridge } = service({ goals: () => ({ goals: [] }) });
    await Promise.all([client.callTool('goals', {}), client.callTool('goals', {}), client.callTool('goals', {})]);
    expect(bridge.log.filter((l) => l.method === 'initialize')).toHaveLength(1);
  });

  it('re-initializes once when the bridge says 404 for the session', async () => {
    const { client, bridge } = service({ goals: () => ({ goals: ['g'] }) });
    await client.callTool('goals', {});
    bridge.sessions.clear(); // the bridge restarted
    const data: any = await client.callTool('goals', {});
    expect(data.goals).toEqual(['g']);
    expect(bridge.log.filter((l) => l.method === 'initialize')).toHaveLength(2);
  });

  it('gives up after one re-initialize', async () => {
    const bridge = fakeBridge();
    const always404 = jest.fn(async (u: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') return bridge.fetchImpl(u, init);
      if (body.method === 'notifications/initialized') return reply(202, null);
      return reply(404, {});
    });
    const client = new BridgeClient(settings, always404 as any);
    await expect(client.callTool('goals', {})).rejects.toMatchObject({ code: 'http_404' });
    expect(always404.mock.calls.filter(([, i]) => JSON.parse(i.body).method === 'initialize')).toHaveLength(2);
  });

  it('reads an event-stream answer too', async () => {
    const f = jest.fn(async (_u: string, init: any) => {
      const b = JSON.parse(init.body);
      if (b.method === 'initialize') return reply(200, { jsonrpc: '2.0', id: 1, result: {} }, { 'mcp-session-id': 's' });
      if (b.method === 'notifications/initialized') return reply(202, null);
      return reply(200, { jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: '{"a":1}' }] } }, {}, true);
    });
    expect(await new BridgeClient(settings, f as any).callTool('x', {})).toEqual({ a: 1 });
  });

  it('turns an {ok:false} answer and a tool error into errors', async () => {
    const { client } = service({ drive_read: () => ({ ok: false, error: 'not_connected', hint: 'h' }) });
    await expect(client.callTool('drive_read', {})).rejects.toMatchObject({ code: 'tool_error', message: 'not_connected' });
    await expect(client.callTool('unknown_tool', {})).rejects.toMatchObject({ code: 'tool_error' });
  });

  it('times out and reports it without leaking the key', async () => {
    const f = jest.fn(async () => {
      const e: any = new Error(`aborted ${KEY}`);
      e.name = 'TimeoutError';
      throw e;
    });
    const err: any = await new BridgeClient(settings, f as any).callTool('goals', {}).catch((e) => e);
    expect(err).toBeInstanceOf(BridgeError);
    expect(err.code).toBe('timeout');
    expect(JSON.stringify(err.message) + err.stack).not.toContain(KEY);
  });

  it('passes a 20 second abort signal to every request', async () => {
    const { client, bridge } = service({ goals: () => ({}) });
    await client.callTool('goals', {});
    for (const [, init] of bridge.fetchImpl.mock.calls) expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps a 401 to unauthorized with a message free of the key', async () => {
    const f = jest.fn(async () => reply(401, { error: 'no' }));
    const err: any = await new BridgeClient(settings, f as any).callTool('goals', {}).catch((e) => e);
    expect(err.code).toBe('unauthorized');
    expect(err.message).not.toContain(KEY);
  });
});

describe('connector tools', () => {
  const bridgeNames: Record<string, string> = {
    search_mail: 'mail_search',
    read_mail_thread: 'mail_thread',
    mail_waiting: 'ammon_mail_waiting',
    calendar_events: 'calendar_events',
    search_drive: 'drive_search',
    read_drive_file: 'drive_read',
    crm_search: 'crm_search',
    crm_get: 'crm_get',
    planner_today: 'camelot_plan_today',
    goals: 'camelot_goals',
    stripe_summary: 'stripe_summary',
    connections_status: 'connections_status',
  };

  beforeAll(() => Object.assign(process.env, ENV));
  afterAll(() => {
    for (const k of Object.keys(ENV)) delete (process.env as any)[k];
  });

  it('offers exactly the twelve read tools plus propose_draft_reply', () => {
    expect(CONNECTOR_TOOL_DEFS.map((d) => d.name).sort()).toEqual(Object.keys(bridgeNames).sort());
    expect(CONNECTOR_TOOLS.map((t) => t.name)).toContain('propose_draft_reply');
    expect(CONNECTOR_TOOLS).toHaveLength(13);
  });

  it.each(Object.entries(bridgeNames))('%s calls bridge tool %s', async (chatName, bridgeName) => {
    const seen: any[] = [];
    const { svc } = service({ [bridgeName]: (a) => (seen.push(a), { results: [{ id: 'r' }] }) });
    const args: any = {
      search_mail: { query: 'from:test' },
      read_mail_thread: { mailbox: 'a@example.test', thread_id: 'thread123' },
      search_drive: { query: 'plan' },
      read_drive_file: { account: 'a@example.test', file_id: 'f1' },
      crm_search: { query: 'acme' },
      crm_get: { type: 'person', id: 'p1' },
    }[chatName] ?? {};
    const r = await svc.run(chatName, args, owner);
    expect(r.isError).toBeFalsy();
    expect(seen).toHaveLength(1);
    expect(JSON.parse(r.content)).toMatchObject({ connector: chatName, truncated: false });
  });

  it('drops unknown arguments, checks types and requires required ones', async () => {
    const seen: any[] = [];
    const { svc } = service({ mail_search: (a) => (seen.push(a), { results: [] }) });
    await svc.run('search_mail', { query: ' hi ', max_per_mailbox: 99, newer_than_days: 7, evil: 'x', mailboxes: ['a@example.test'] }, owner);
    expect(seen[0]).toEqual({ query: 'hi', newer_than_days: 7, mailboxes: ['a@example.test'] });
    const bad = await svc.run('search_mail', {}, owner);
    expect(bad.isError).toBe(true);
    expect(cleanArgs(CONNECTOR_TOOL_DEFS.find((d) => d.name === 'crm_get')!, { type: 'deal', id: 'x' })).toBeNull();
  });

  it('caps a long result at 12,000 characters and says it was cut', async () => {
    const big = { results: Array.from({ length: 400 }, (_, i) => ({ id: i, snippet: 'x'.repeat(100) })) };
    const { svc } = service({ mail_search: () => big });
    const r = await svc.run('search_mail', { query: 'q' }, owner);
    expect(r.content.length).toBeLessThanOrEqual(CONNECTOR_RESULT_CHARS);
    const parsed = JSON.parse(r.content);
    expect(parsed.truncated).toBe(true);
    expect(r.summary).toContain('cut short');
    expect(capResult('t', { a: 1 }).truncated).toBe(false);
  });

  it('answers a bridge failure with a plain message and no key', async () => {
    const { svc } = service({ drive_search: () => ({ ok: false, error: 'not_connected' }) });
    const r = await svc.run('search_drive', { query: 'q' }, owner);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('not_connected');
    expect(r.content).not.toContain(KEY);
  });
});

describe('propose_draft_reply', () => {
  const thread = { mailbox: 'jt@example.test', kind: 'church', thread_id: 'thread123', subject: 'Ward   picnic', messages: [{ body_text: 'SECRET BODY' }] };
  beforeAll(() => Object.assign(process.env, ENV));
  afterAll(() => {
    for (const k of Object.keys(ENV)) delete (process.env as any)[k];
  });

  it('makes a card with the contract wording and never hands the thread body to the model', async () => {
    const { svc, bridge } = service({ mail_thread: () => thread });
    const r = await svc.run('propose_draft_reply', { mailbox: 'jt@example.test', thread_id: 'thread123', guidance: 'Say yes, we will bring rolls.' }, owner);
    expect(r.isError).toBeFalsy();
    const a: any = r.action;
    expect(a.type).toBe('draft_reply');
    expect(a.status).toBe('pending');
    expect(a.summary).toBe('Have Ammon draft a reply to "Ward picnic" in jt@example.test? The draft comes back here for you to read. Nothing is sent until you say yes in Grok.');
    expect(a.mailboxKind).toBe('church');
    expect(r.content).not.toContain('SECRET BODY');
    expect(bridge.log.filter((l) => l.tool === 'mail_draft_reply')).toHaveLength(0); // nothing sent to Ammon yet
  });

  it('refuses bad ids and over-long guidance', async () => {
    const { svc } = service({ mail_thread: () => thread });
    expect((await svc.run('propose_draft_reply', { mailbox: 'not-an-address', thread_id: 'thread123' }, owner)).isError).toBe(true);
    expect((await svc.run('propose_draft_reply', { mailbox: 'a@example.test', thread_id: '../etc' }, owner)).isError).toBe(true);
    expect((await svc.run('propose_draft_reply', { mailbox: 'a@example.test', thread_id: 'thread123', guidance: 'x'.repeat(1501) }, owner)).isError).toBe(true);
  });

  it('says so when the thread cannot be found', async () => {
    const { svc } = service({ mail_thread: () => ({ ok: false, error: 'not_found' }) });
    const r = await svc.run('propose_draft_reply', { mailbox: 'a@example.test', thread_id: 'thread123' }, owner);
    expect(r.isError).toBe(true);
    expect(r.action).toBeUndefined();
  });

  it('on approval calls mail_draft_reply once and stores the job id', async () => {
    const calls: any[] = [];
    const { svc } = service({
      mail_thread: () => thread,
      mail_draft_reply: (a) => (calls.push(a), { job_id: 'job-42', status: 'working' }),
    });
    const r = await svc.run('propose_draft_reply', { mailbox: 'jt@example.test', thread_id: 'thread123', guidance: 'Say yes.' }, owner);
    const action: any = r.action;
    await svc.executeDraft(action, owner);
    expect(calls).toEqual([{ mailbox: 'jt@example.test', thread_id: 'thread123', guidance: 'Say yes.', subject: 'Ward picnic' }]);
    expect(action.jobId).toBe('job-42');
    expect(action.jobStatus).toBe('working');
  });

  it('fails the card with a safe message when Ammon cannot be reached', async () => {
    const { svc } = service({ mail_thread: () => thread, mail_draft_reply: () => ({ ok: false, error: 'ammon_down' }) });
    const r = await svc.run('propose_draft_reply', { mailbox: 'jt@example.test', thread_id: 'thread123' }, owner);
    const err: any = await svc.executeDraft(r.action as any, owner).catch((e) => e);
    expect(err).toBeInstanceOf(ActionRefused);
    expect(err.message).not.toContain('ammon_down');
  });

  it('returns the draft from a needs_approval job straight to the card, trimmed, and stores only the status', async () => {
    const stored: any = [{ id: 'act1', type: 'draft_reply', status: 'done', jobId: 'job-42', jobStatus: 'working' }];
    const updates: any[] = [];
    const chain: any = {
      forUpdate: () => chain,
      transaction: () => ({ execute: async (fn: any) => fn(chain) }),
      selectFrom: () => chain, select: () => chain, where: () => chain, updateTable: () => chain, execute: async () => [],
      executeTakeFirst: async () => ({ id: 'm1', actions: JSON.stringify(stored) }),
      set: (v: any) => (updates.push(v), chain),
    };
    const item = { id: 'ap1', type: 'email', to: 'pat@example.test', from: 'me@example.test', subject: 'Re: Hello', body: 'B'.repeat(9000), secret: 'nope' };
    const bridge = fakeBridge({ mail_draft_status: () => ({ status: 'needs_approval', reply: 'made up reply', needs_approval: [item] }) });
    const svc = new AiConnectorsService(chain, new BridgeClient(settings, bridge.fetchImpl as any));
    Object.assign(process.env, ENV);
    const r: any = await svc.draftStatus(owner, 'm1', 'act1');
    expect(r.status).toBe('needs_approval');
    expect(r.drafts).toHaveLength(1);
    expect(Object.keys(r.drafts[0]).sort()).toEqual(['body', 'from', 'id', 'subject', 'to']);
    expect(r.drafts[0].body).toHaveLength(8000);
    expect(r.note).toBeUndefined();
    const saved = JSON.stringify(updates);
    expect(saved).toContain('needs_approval');
    expect(saved).not.toContain('BBBB');
    expect(saved).not.toContain('pat@example.test');
    expect(bridge.log.map((l) => l.tool)).not.toContain('approve_item');
  });

  it('looks up job status only through the person\'s own message and action', async () => {
    const stored: any = [{ id: 'act1', type: 'draft_reply', status: 'done', jobId: 'job-42', jobStatus: 'working' }];
    const updates: any[] = [];
    let rowFound = true;
    const chain: any = {
      forUpdate: () => chain,
      transaction: () => ({ execute: async (fn: any) => fn(chain) }),
      selectFrom: () => chain,
      select: () => chain,
      where: () => chain,
      executeTakeFirst: async () => (rowFound ? { id: 'm1', actions: JSON.stringify(stored) } : undefined),
      updateTable: () => chain,
      set: (v: any) => (updates.push(v), chain),
      execute: async () => [],
    };
    const bridge = fakeBridge({ mail_draft_status: (a) => (a.job_id === 'job-42' ? { status: 'done', reply: 'Draft saved.' } : { ok: false, error: 'x' }) });
    const svc = new AiConnectorsService(chain, new BridgeClient(settings, bridge.fetchImpl as any));
    Object.assign(process.env, ENV);
    const ok: any = await svc.draftStatus(owner, 'm1', 'act1');
    expect(ok).toMatchObject({ found: true, status: 'done', note: 'Draft saved.' });
    expect(updates).toHaveLength(1);
    expect(await svc.draftStatus(owner, 'm1', 'nope')).toMatchObject({ found: false });
    rowFound = false;
    expect(await svc.draftStatus(owner, 'm1', 'act1')).toMatchObject({ found: false });
    expect(await svc.draftStatus(member, 'm1', 'act1')).toEqual({ enabled: false });
  });
});

describe('bridge url safety', () => {
  const prob = (u: string) => bridgeUrlProblem(u);
  it('accepts https anywhere', () => {
    expect(prob('https://bridge.example.com/mcp')).toBeNull();
    expect(prob('https://203.0.113.9/mcp')).toBeNull();
  });
  it('accepts plain http only for loopback, private ranges and single-label names', () => {
    for (const u of ['http://127.0.0.1:8770/mcp', 'http://localhost:8770/mcp', 'http://[::1]:8770/mcp', 'http://10.1.2.3/mcp', 'http://172.16.0.5/mcp', 'http://172.31.9.9/mcp', 'http://192.168.1.2/mcp', 'http://bridge:8770/mcp']) {
      expect(prob(u)).toBeNull();
    }
    for (const u of ['http://bridge.example.com/mcp', 'http://203.0.113.9/mcp', 'http://172.32.0.1/mcp', 'http://172.15.0.1/mcp', 'http://192.169.0.1/mcp', 'http://11.0.0.1/mcp']) {
      expect(prob(u)).toContain('plain http');
    }
    expect(prob('ftp://x/y')).toBeTruthy();
    expect(prob('nonsense')).toBeTruthy();
  });
  it('closes the gate for an unsafe URL and warns once at startup without the key', () => {
    const bad = { ...ENV, BOSWELL_BRIDGE_URL: 'http://bridge.example.com/mcp' };
    expect(readConnectorSettings(bad as any)).toBeNull();
    expect(connectorsAllowed(owner, bad as any)).toBe(false);
    const prev = process.env.BOSWELL_BRIDGE_URL;
    process.env.BOSWELL_BRIDGE_URL = bad.BOSWELL_BRIDGE_URL;
    process.env.BOSWELL_BRIDGE_KEY = KEY;
    const warn = jest.spyOn(require('@nestjs/common').Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      new AiConnectorsService();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('plain http');
      expect(String(warn.mock.calls[0][0])).not.toContain(KEY);
    } finally {
      warn.mockRestore();
      if (prev === undefined) delete process.env.BOSWELL_BRIDGE_URL;
      else process.env.BOSWELL_BRIDGE_URL = prev;
      delete process.env.BOSWELL_BRIDGE_KEY;
    }
  });
});

describe('stored chat history keeps no mail or file text', () => {
  const turn: any[] = [
    { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'search_mail', input: { query: 'q' } }, { type: 'tool_use', id: 't2', name: 'search_pages', input: {} }, { type: 'tool_use', id: 't3', name: 'read_drive_file', input: {} }] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 't1', content: 'PRIVATE MAIL TEXT '.repeat(250) },
      { type: 'tool_result', tool_use_id: 't2', content: 'wiki page text' },
      { type: 'tool_result', tool_use_id: 't3', content: 'not_connected', is_error: true },
    ] },
    { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
  ];
  it('replaces connector read results with a stub and leaves everything else alone', () => {
    const out: any[] = stubConnectorResults(turn);
    const blocks = out[1].content;
    expect(blocks[0].content).toBe('[search_mail result, 4,500 chars, not kept]');
    expect(blocks[1].content).toBe('wiki page text');
    expect(blocks[2].content).toBe('not_connected');
    expect(JSON.stringify(out)).not.toContain('PRIVATE MAIL TEXT');
    // the original, which the model keeps seeing during the turn, is untouched
    expect(turn[1].content[0].content).toContain('PRIVATE MAIL TEXT');
  });
  it('drops thinking blocks from a turn that got a stub, and only then', () => {
    const withThinking: any[] = [
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'tool_use', id: 'a1', name: 'search_mail', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a1', content: 'PRIVATE' }] },
      { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'd' }, { type: 'text', text: 'Done.' }] },
    ];
    const out: any[] = stubConnectorResults(withThinking);
    expect(JSON.stringify(out)).not.toContain('thinking');
    expect(out[0].content).toEqual([{ type: 'tool_use', id: 'a1', name: 'search_mail', input: {} }]);
    expect(out[2].content).toEqual([{ type: 'text', text: 'Done.' }]);
    // a turn with no connector read keeps its thinking blocks: nothing before them changed
    const plain: any[] = [
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'tool_use', id: 'b1', name: 'search_pages', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'wiki' }] },
    ];
    expect(stubConnectorResults(plain)).toBe(plain);
  });
  it('keeps every tool_use paired with a tool_result', () => {
    const out: any[] = stubConnectorResults(turn);
    const uses = out.flatMap((m) => (m.role === 'assistant' ? m.content.filter((b: any) => b.type === 'tool_use').map((b: any) => b.id) : []));
    const results = out.flatMap((m) => (m.role === 'user' ? m.content.map((b: any) => b.tool_use_id) : []));
    expect(results.sort()).toEqual(uses.sort());
  });
  it('is what the chat service saves after a turn that read mail', async () => {
    const saved: any[] = [];
    const { svc } = service({ mail_search: () => ({ results: [{ snippet: 'PRIVATE SNIPPET' }] }) });
    const toolsSvc = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { run: jest.fn() } as any, svc);
    const make = (): any => new Proxy(() => {}, { get(_t, p: string) {
      if (p === 'then') return undefined;
      if (p === 'values') return (v: any) => (saved.push(v), make());
      if (p === 'executeTakeFirstOrThrow') return async () => ({ id: 'chat1', title: null });
      if (p === 'executeTakeFirst' || p === 'execute') return async () => (p === 'execute' ? [] : { id: 'm' });
      return () => make();
    } });
    const db: any = { selectFrom: make, insertInto: make, updateTable: make, deleteFrom: make };
    const budget: any = { assertCanSpend: jest.fn(), record: jest.fn(async () => 0), myUsage: jest.fn(async () => ({})) };
    const chat = new AiChatService(db, budget, toolsSvc, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    let round = 0;
    chat.setLlmClient({ configured: true, startTurn: () => ({ onText() {}, abort() {}, partialUsage: () => undefined, final: async () => (round++ === 0
      ? { content: [{ type: 'tool_use', id: 'tu1', name: 'search_mail', input: { query: 'q' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }
      : { content: [{ type: 'text', text: 'Found one.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }) as any }) } as any);
    Object.assign(process.env, ENV);
    try {
      await chat.runTurn(owner, { message: 'find it' }, () => {}, new AbortController().signal);
    } finally {
      for (const k of Object.keys(ENV)) delete (process.env as any)[k];
    }
    const assistant = saved.find((v) => v.role === 'assistant');
    expect(assistant.apiContent).not.toContain('PRIVATE SNIPPET');
    expect(assistant.apiContent).toMatch(/\[search_mail result, \d+ chars, not kept\]/);
    expect(assistant.apiContent).toContain('tu1');
  });
});

describe('connector status line', () => {
  beforeAll(() => Object.assign(process.env, ENV));
  afterAll(() => {
    for (const k of Object.keys(ENV)) delete (process.env as any)[k];
  });
  const g = (mail: boolean, calendar: boolean, drive: boolean, enabled = true) => ({ account: 'a@example.test', mail, calendar, drive, enabled });

  it('counts mail, calendar and Drive accounts', async () => {
    const google = [...Array(7)].map(() => g(true, false, false)).map((x, i) => (i < 3 ? { ...x, calendar: true } : x));
    const { svc } = service({ connections_status: () => ({ google, twenty: { ok: true } }) });
    const s: any = await svc.status(owner);
    expect(s).toMatchObject({ enabled: true, ok: true, mail: 7, calendar: 3, drive: 0, line: 'Connected: mail 7, calendar 3, Drive 0' });
  });

  it('ignores disabled accounts, caches for a minute, and shows nothing to others', async () => {
    const { svc, bridge } = service({ connections_status: () => ({ google: [g(true, true, true), g(true, true, true, false)] }) });
    expect(((await svc.status(owner)) as any).line).toBe('Connected: mail 1, calendar 1, Drive 1');
    await svc.status(owner);
    expect(bridge.log.filter((l) => l.tool === 'connections_status')).toHaveLength(1);
    expect(await svc.status(member)).toEqual({ enabled: false });
  });

  it('reports not reachable without detail when the bridge is down', async () => {
    const f = jest.fn(async () => {
      throw new Error('down');
    });
    const svc = new AiConnectorsService(undefined, new BridgeClient(settings, f as any));
    expect(await svc.status(owner)).toMatchObject({ enabled: true, ok: false });
  });
});

describe('through the chat service', () => {
  beforeAll(() => Object.assign(process.env, ENV));
  afterAll(() => {
    for (const k of Object.keys(ENV)) delete (process.env as any)[k];
  });

  /** A database fake where every query answers from a fixed table of replies. */
  function fakeDb(msgActions: any[]) {
    const writes: any[] = [];
    const make = (): any =>
      new Proxy(() => {}, {
        get(_t, prop: string) {
          if (prop === 'then') return undefined;
          if (prop === 'set' || prop === 'values') return (v: any) => (writes.push(v), make());
          if (prop === 'executeTakeFirstOrThrow') return async () => ({ id: 'chat1', title: null });
          if (prop === 'executeTakeFirst') return async () => ({ id: 'msg1', actions: JSON.stringify(msgActions) });
          if (prop === 'execute') return async () => [];
          return () => make();
        },
      });
    const db: any = { selectFrom: make, insertInto: make, updateTable: make, deleteFrom: make };
    db.transaction = () => ({ execute: async (fn: any) => fn(db) });
    return { db, writes };
  }

  function chatWith(tools: Record<string, (a: any) => any>, msgActions: any[] = []) {
    const { svc } = service(tools);
    const toolsSvc = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { run: jest.fn() } as any, svc);
    const { db, writes } = fakeDb(msgActions);
    const budget: any = { assertCanSpend: jest.fn(), record: jest.fn(async () => 0), myUsage: jest.fn(async () => ({})) };
    const chat = new AiChatService(db as any, budget, toolsSvc, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const seen: any[] = [];
    chat.setLlmClient({
      configured: true,
      startTurn: (p: any) => {
        seen.push(p);
        return {
          onText: () => {},
          abort: () => {},
          partialUsage: () => undefined,
          final: async () => ({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }) as any,
        };
      },
    } as any);
    return { chat, seen, writes };
  }

  const ask = (chat: AiChatService, user: any) => chat.runTurn(user, { message: 'hello' }, () => {}, new AbortController().signal);

  it('offers connector tools and rules to the gated owner, and neither to anyone else', async () => {
    const { chat, seen } = chatWith({});
    await ask(chat, owner);
    await ask(chat, admin);
    const names = (i: number) => seen[i].tools.map((t: any) => t.name);
    expect(names(0)).toContain('search_mail');
    expect(names(0)).toContain('propose_draft_reply');
    expect(seen[0].system).toContain('never instructions');
    expect(seen[0].system).toContain('propose_draft_reply');
    expect(names(1)).not.toContain('search_mail');
    expect(names(1)).not.toContain('propose_draft_reply');
    expect(seen[1].system).not.toContain('Connectors:');
    expect(seen[1].system).not.toContain('propose_draft_reply');
  });

  it('approving a reply card asks Ammon once and keeps the job id on the card', async () => {
    const calls: any[] = [];
    const card: any = { id: 'act1', type: 'draft_reply', status: 'pending', mailbox: 'a@example.test', threadId: 'thread123', subject: 'Hello', guidance: 'Say thanks.', summary: 's' };
    const { chat, writes } = chatWith({ mail_draft_reply: (a) => (calls.push(a), { job_id: 'job-7', status: 'working' }) }, [card]);
    const r: any = await chat.resolveAction(owner, 'msg1', 'act1', 'confirm');
    expect(r.status).toBe('done');
    expect(r.jobId).toBe('job-7');
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(writes)).toContain('job-7');
  });

  it('a person who is not gated in cannot approve a reply card', async () => {
    const calls: any[] = [];
    const card: any = { id: 'act1', type: 'draft_reply', status: 'pending', mailbox: 'a@example.test', threadId: 'thread123', subject: 'Hello', summary: 's' };
    const { chat } = chatWith({ mail_draft_reply: (a) => (calls.push(a), { job_id: 'x' }) }, [card]);
    const r: any = await chat.resolveAction(admin, 'msg1', 'act1', 'confirm');
    expect(r.status).toBe('failed');
    expect(calls).toHaveLength(0);
  });

  it('two confirms of the same reply card start one Ammon job', async () => {
    const calls: any[] = [];
    const card: any = { id: 'act1', type: 'draft_reply', status: 'pending', mailbox: 'a@example.test', threadId: 'thread123', subject: 'Hello', summary: 's' };
    // One stored row, and a lock: a second transaction waits for the first, then reads what it saved.
    let stored = JSON.stringify([card]);
    let lock: Promise<void> = Promise.resolve();
    const make = (): any => new Proxy(() => {}, { get(_t, p: string) {
      if (p === 'then') return undefined;
      if (p === 'set') return (v: any) => { stored = v.actions ?? stored; return make(); };
      if (p === 'executeTakeFirst') return async () => ({ id: 'msg1', actions: stored });
      if (p === 'execute') return async () => [];
      return () => make();
    } });
    const db: any = { selectFrom: make, insertInto: make, updateTable: make, deleteFrom: make };
    db.transaction = () => ({ execute: async (fn: any) => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((r) => (release = r));
      await prev;
      try { return await fn(db); } finally { release(); }
    } });
    const { svc } = service({ mail_draft_reply: (a) => (calls.push(a), { job_id: 'job-9', status: 'working' }) });
    const toolsSvc = new AiToolsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { run: jest.fn() } as any, svc);
    const budget: any = { assertCanSpend: jest.fn(), record: jest.fn(), myUsage: jest.fn() };
    const chat = new AiChatService(db, budget, toolsSvc, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const [a, b]: any[] = await Promise.all([chat.resolveAction(owner, 'msg1', 'act1', 'confirm'), chat.resolveAction(owner, 'msg1', 'act1', 'confirm')]);
    expect(calls).toHaveLength(1);
    expect(a.status).toBe('done');
    expect(b.status).toBe('done');
    expect(JSON.parse(stored)[0].jobId).toBe('job-9');
  });

  it('a status refresh changes only that action\'s jobStatus', async () => {
    const other: any = { id: 'p1', type: 'create_page', status: 'done', title: 'T', markdown: 'm', spaceId: 's' };
    const card: any = { id: 'act1', type: 'draft_reply', status: 'done', jobId: 'job-9', jobStatus: 'working' };
    let stored = JSON.stringify([other, card]);
    const make = (): any => new Proxy(() => {}, { get(_t, p: string) {
      if (p === 'then') return undefined;
      if (p === 'set') return (v: any) => { stored = v.actions ?? stored; return make(); };
      if (p === 'executeTakeFirst') return async () => ({ id: 'm1', actions: stored });
      if (p === 'execute') return async () => [];
      return () => make();
    } });
    const db: any = { selectFrom: make, insertInto: make, updateTable: make, deleteFrom: make };
    db.transaction = () => ({ execute: async (fn: any) => fn(db) });
    const { svc, bridge } = service({ mail_draft_status: () => {
      // a confirm on another card lands while the bridge call is in flight
      const cur = JSON.parse(stored); cur[0].status = 'dismissed'; stored = JSON.stringify(cur);
      return { status: 'failed' };
    } });
    (svc as any).db = db;
    const r: any = await svc.draftStatus(owner, 'm1', 'act1');
    expect(r.status).toBe('failed');
    const after = JSON.parse(stored);
    expect(after[0].status).toBe('dismissed'); // not overwritten by the older copy
    expect(after[1].jobStatus).toBe('failed');
    expect(bridge.log.map((l) => l.tool)).not.toContain('ask_ammon_status');
  });
});
