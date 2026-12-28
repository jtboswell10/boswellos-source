// Change feed tools against a stub server that plays /api/boswell/changes and /watches/*.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DocmostClient } from './docmost.js';
import { CHANGE_KINDS, pageUrl, registerChangesTools } from './changes-tools.js';
import { registerTools } from './tools.js';

const PAGE = '11111111-1111-4111-8111-111111111111';
const W1 = '33333333-3333-4333-8333-333333333333';

class Stub {
  calls: { path: string; body: any; auth: string | null }[] = [];
  changes = [
    { seq: 11, at: '2026-12-08T10:00:00.000Z', kind: 'row.created', spaceId: 's1', spaceSlug: 'general', pageId: PAGE, slugId: 'dbslug1', rowId: 'r1', actorId: 'u1', actorName: 'Ammon', actorIsBot: true, title: 'Contacts', detail: { columns: ['Name', 'Amount'] } },
    { seq: 12, at: '2026-12-08T10:01:00.000Z', kind: 'page.updated', spaceId: 's1', spaceSlug: null, pageId: PAGE, slugId: null, rowId: null, actorId: null, actorName: null, actorIsBot: false, title: null, detail: null },
  ];
  watch = { id: W1, targetPageId: PAGE, pageTitle: 'Contacts', slugId: 'dbslug1', spaceSlug: 'general', kinds: ['row.created'], instruction: 'Tell me', actor: 'ammon', active: true, lastSeq: 10, createdBy: 'u9', createdByEmail: 'owner@example.test', createdAt: '2026-12-08T09:00:00.000Z', updatedAt: '2026-12-08T09:00:00.000Z' };
  failWith: { status: number; message: string } | null = null;

  fetch: typeof fetch = async (url, init) => {
    const path = String(url).replace(/^.*\/api/, '');
    const body = JSON.parse(String(init?.body ?? '{}'));
    this.calls.push({ path, body, auth: (init?.headers as Record<string, string>)?.authorization ?? null });
    if (this.failWith) {
      return new Response(JSON.stringify({ message: this.failWith.message, statusCode: this.failWith.status }), { status: this.failWith.status });
    }
    let data: any;
    switch (path) {
      case '/boswell/changes': data = { items: this.changes, nextSeq: 12, more: false }; break;
      case '/boswell/watches/list': data = { items: [this.watch] }; break;
      case '/boswell/watches/set': data = { ...this.watch, ...(body.id ? { id: body.id } : {}), instruction: body.instruction, actor: body.actor, active: body.active ?? true, kinds: body.kinds ?? [] }; break;
      case '/boswell/watches/remove': data = { ...this.watch, active: false }; break;
      case '/boswell/watches/ack': data = { ...this.watch, lastSeq: body.seq }; break;
      default: return new Response(JSON.stringify({ message: 'no route', statusCode: 404 }), { status: 404 });
    }
    return new Response(JSON.stringify({ data, success: true, status: 200 }), { status: 200 });
  };
}

type Registered = { name: string; config: any; handler: (a: any) => Promise<any> };

function setup() {
  const stub = new Stub();
  const tools = new Map<string, Registered>();
  const fakeServer: any = { registerTool: (name: string, config: any, handler: any) => tools.set(name, { name, config, handler }) };
  registerChangesTools(fakeServer, new DocmostClient('http://docmost.test', 'BOTKEY', stub.fetch));
  const call = async (name: string, args: any) => {
    const t = tools.get(name)!;
    const parsed = t.config.inputSchema.parse(args);
    const res = await t.handler(parsed);
    const text = res.content[0].text as string;
    return { isError: !!res.isError, text, json: res.isError ? null : JSON.parse(text) };
  };
  return { stub, tools, call };
}

test('registers exactly the five change feed tools, none of which deletes', () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), ['changes', 'watch_ack', 'watch_list', 'watch_remove', 'watch_set']);
  for (const name of tools.keys()) assert.doesNotMatch(name, /delete|drop/);
  for (const t of tools.values()) assert.equal((z.toJSONSchema(t.config.inputSchema) as any).type, 'object', t.name);
});

test('registerTools wires them in next to the page and database tools', () => {
  const all = new Map<string, any>();
  registerTools({ registerTool: (n: string, c: any) => all.set(n, c) } as any, new DocmostClient('http://x', 'k', new Stub().fetch));
  for (const n of ['changes', 'watch_list', 'watch_set', 'watch_remove', 'watch_ack', 'get_page', 'database_query']) assert.ok(all.has(n), n);
});

test('changes: sends the bot key and the right body, shapes the answer to the contract', async () => {
  const { stub, call } = setup();
  const r = await call('changes', { since_seq: 10, limit: 20, space: 'general', kinds: ['row.created'], page_id: PAGE });
  assert.deepEqual(stub.calls[0], {
    path: '/boswell/changes',
    auth: 'Bearer BOTKEY',
    body: { sinceSeq: 10, limit: 20, space: 'general', kinds: ['row.created'], pageId: PAGE },
  });
  assert.equal(r.json.next_seq, 12);
  assert.equal(r.json.more, false);
  assert.deepEqual(Object.keys(r.json.changes[0]).sort(), ['actor', 'actor_id', 'actor_is_bot', 'at', 'detail', 'kind', 'page_id', 'row_id', 'seq', 'space', 'title', 'url']);
  assert.deepEqual(r.json.changes[0], {
    seq: 11, at: '2026-12-08T10:00:00.000Z', kind: 'row.created', space: 'general', page_id: PAGE, row_id: 'r1',
    title: 'Contacts', url: '/s/general/p/dbslug1', actor: 'Ammon', actor_id: 'u1', actor_is_bot: true, detail: { columns: ['Name', 'Amount'] },
  });
  // missing slug or space: no url, space falls back to the id, empty title is ''
  assert.equal(r.json.changes[1].url, null);
  assert.equal(r.json.changes[1].space, 's1');
  assert.equal(r.json.changes[1].title, '');
  assert.equal(r.json.changes[1].actor_id, null);
});

test('changes: defaults to 50, leaves since_seq out, and refuses a bad limit or kind', async () => {
  const { stub, call, tools } = setup();
  await call('changes', {});
  assert.equal(stub.calls[0].body.limit, 50);
  assert.equal(stub.calls[0].body.sinceSeq, undefined);
  const schema = tools.get('changes')!.config.inputSchema;
  assert.throws(() => schema.parse({ limit: 0 }));
  assert.throws(() => schema.parse({ limit: 201 }));
  assert.throws(() => schema.parse({ since_seq: -1 }));
  assert.throws(() => schema.parse({ kinds: ['page.exploded'] }));
  for (const k of CHANGE_KINDS) schema.parse({ kinds: [k] });
});

test('pageUrl is absolute when BOSWELL_PUBLIC_URL is set', () => {
  const old = process.env.BOSWELL_PUBLIC_URL;
  try {
    process.env.BOSWELL_PUBLIC_URL = 'https://wiki.example.test/';
    assert.equal(pageUrl('general', 'abc'), 'https://wiki.example.test/s/general/p/abc');
    assert.equal(pageUrl(null, 'abc'), null);
  } finally {
    if (old === undefined) delete process.env.BOSWELL_PUBLIC_URL;
    else process.env.BOSWELL_PUBLIC_URL = old;
  }
});

test('watch_list shapes watches', async () => {
  const { call } = setup();
  const r = await call('watch_list', {});
  assert.deepEqual(r.json.watches[0], {
    id: W1, target_page_id: PAGE, page_title: 'Contacts', url: '/s/general/p/dbslug1', kinds: ['row.created'],
    instruction: 'Tell me', actor: 'ammon', active: true, last_seq: 10,
    created_by: 'u9', created_by_email: 'owner@example.test',
    created_at: '2026-12-08T09:00:00.000Z', updated_at: '2026-12-08T09:00:00.000Z',
  });
});

test('watch_set: creates and changes, validates actor and instruction', async () => {
  const { stub, call, tools } = setup();
  const created = await call('watch_set', { target_page_id: PAGE, kinds: ['row.created', 'row.updated'], instruction: 'Summarise it', actor: 'grok' });
  assert.deepEqual(stub.calls[0].body, { targetPageId: PAGE, kinds: ['row.created', 'row.updated'], instruction: 'Summarise it', actor: 'grok' });
  assert.equal(created.json.watch.actor, 'grok');
  assert.equal(created.json.watch.active, true);

  await call('watch_set', { id: W1, target_page_id: PAGE, instruction: 'Off now', actor: 'ammon', active: false });
  assert.equal(stub.calls[1].body.id, W1);
  assert.equal(stub.calls[1].body.active, false);

  const schema = tools.get('watch_set')!.config.inputSchema;
  assert.throws(() => schema.parse({ target_page_id: PAGE, instruction: 'x', actor: 'claude' }));
  assert.throws(() => schema.parse({ target_page_id: PAGE, instruction: '', actor: 'ammon' }));
  assert.throws(() => schema.parse({ target_page_id: PAGE, instruction: 'x'.repeat(2001), actor: 'ammon' }));
  assert.throws(() => schema.parse({ instruction: 'x', actor: 'ammon' }));
});

test('watch_remove switches off, deletes nothing; watch_ack moves last_seq', async () => {
  const { stub, call } = setup();
  const r = await call('watch_remove', { id: W1 });
  assert.equal(stub.calls[0].path, '/boswell/watches/remove');
  assert.equal(r.json.watch.active, false);
  const a = await call('watch_ack', { id: W1, seq: 12 });
  assert.deepEqual(stub.calls[1], { path: '/boswell/watches/ack', auth: 'Bearer BOTKEY', body: { id: W1, seq: 12 } });
  assert.equal(a.json.watch.last_seq, 12);
  assert.ok(stub.calls.every((c) => !/delete/.test(c.path)));
});

test('a refusal from the server comes back as a tool error with a hint, not a throw', async () => {
  const { stub, call } = setup();
  stub.failWith = { status: 403, message: 'Only the owner, an admin or the bot key can manage watches.' };
  const r = await call('watch_list', {});
  assert.equal(r.isError, true);
  assert.match(r.text, /Docmost refused/);
  assert.match(r.text, /not allowed/);
  stub.failWith = { status: 400, message: 'seq is beyond the newest change' };
  const a = await call('watch_ack', { id: W1, seq: 999 });
  assert.equal(a.isError, true);
  assert.match(a.text, /beyond the newest change/);
});

test('a missing key or an unreachable server is an error result', async () => {
  const tools = new Map<string, Registered>();
  registerChangesTools(
    { registerTool: (name: string, config: any, handler: any) => tools.set(name, { name, config, handler }) } as any,
    new DocmostClient('http://docmost.test', '', async () => { throw new Error('connect ECONNREFUSED'); }),
  );
  const res = await tools.get('changes')!.handler({ limit: 5 });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /unreachable/);
});
