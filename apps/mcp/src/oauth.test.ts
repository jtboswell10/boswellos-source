import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OAuth, TOKEN_PREFIX } from './oauth.js';

const mk = () => new OAuth('s3cret', 'https://mcp.example.com', async (k) => k === 'GOODKEY');
const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');

async function flow(o: OAuth) {
  const reg = o.register({ redirect_uris: ['https://claude.ai/cb'], client_name: 'Duet' });
  assert.equal(reg.status, 201);
  const client_id = (reg.body as any).client_id;
  const form = new URLSearchParams({ client_id, redirect_uri: 'https://claude.ai/cb', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', bot_key: 'GOODKEY' });
  return { client_id, form };
}

test('full code + PKCE + refresh flow ends in the bot key', async () => {
  const o = mk();
  const { client_id, form } = await flow(o);
  const a = await o.authorizeSubmit(form, '1.1.1.1');
  assert.equal(a.status, 302);
  const loc = new URL(a.location!);
  assert.equal(loc.searchParams.get('state'), 'xyz');
  const t = o.token(new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code')!, redirect_uri: 'https://claude.ai/cb', client_id, code_verifier: verifier }));
  assert.equal(t.status, 200);
  const body = t.body as any;
  assert.ok(body.access_token.startsWith(TOKEN_PREFIX));
  assert.equal(o.botKeyFromAccessToken(body.access_token), 'GOODKEY');
  const r = o.token(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: body.refresh_token }));
  assert.equal(o.botKeyFromAccessToken((r.body as any).access_token), 'GOODKEY');
});

test('wrong verifier, wrong key, bad redirect and tampering are refused', async () => {
  const o = mk();
  const { client_id, form } = await flow(o);
  const a = await o.authorizeSubmit(form, '2.2.2.2');
  const code = new URL(a.location!).searchParams.get('code')!;
  const bad = o.token(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: 'https://claude.ai/cb', client_id, code_verifier: 'x'.repeat(50) }));
  assert.equal(bad.status, 400);
  form.set('bot_key', 'NOPE');
  assert.equal((await o.authorizeSubmit(form, '3.3.3.3')).status, 401);
  form.set('redirect_uri', 'https://evil.example/cb');
  assert.equal((await o.authorizeSubmit(form, '4.4.4.4')).status, 400);
  assert.equal(o.botKeyFromAccessToken(TOKEN_PREFIX + 'AAAA'), null);
  assert.equal(o.register({ redirect_uris: ['javascript:alert(1)'] }).status, 400);
  assert.equal(mk().botKeyFromAccessToken('x'), null);
  assert.equal(new OAuth('other', 'https://a', async () => true).open(code, 'code'), null);
});
