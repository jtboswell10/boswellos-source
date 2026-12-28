// Stateless OAuth 2.1 front door for the MCP server (AGPL-3.0).
//
// Some MCP clients (Claude Duet, claude.ai connectors) cannot send a custom
// header; they only speak OAuth with dynamic client registration and PKCE.
// This module lets them sign in with a BoswellOS bot key while the server
// still stores nothing: client ids, codes and tokens are AES-256-GCM sealed
// blobs that carry what they need. The bot key stays the only credential, so
// revoking the bot kills every token minted from it.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOKEN_PREFIX = 'bosat_';
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_S = 90 * 86400;
const CODE_TTL_S = 300;

type Sealed = Record<string, unknown> & { t: string; exp: number };

export class OAuth {
  private readonly key: Buffer;
  private readonly fails = new Map<string, { n: number; reset: number }>();

  constructor(
    secret: string,
    readonly issuer: string,
    private readonly validateBotKey: (key: string) => Promise<boolean>,
  ) {
    this.key = createHash('sha256').update(`boswellos-mcp-oauth\0${secret}`).digest();
  }

  // ---- sealing ----
  seal(payload: Sealed): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
  }

  open(blob: string, type: string): Sealed | null {
    try {
      const raw = Buffer.from(blob, 'base64url');
      if (raw.length < 29) return null;
      const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      const out = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as Sealed;
      if (out.t !== type || typeof out.exp !== 'number' || out.exp < Date.now() / 1000) return null;
      return out;
    } catch {
      return null;
    }
  }

  private now() {
    return Math.floor(Date.now() / 1000);
  }

  /** The bot key behind an access token, or null. */
  botKeyFromAccessToken(token: string): string | null {
    if (!token.startsWith(TOKEN_PREFIX)) return null;
    const p = this.open(token.slice(TOKEN_PREFIX.length), 'access');
    return p ? String(p.bk) : null;
  }

  // ---- discovery ----
  protectedResource() {
    return { resource: `${this.issuer}/mcp`, authorization_servers: [this.issuer], bearer_methods_supported: ['header'] };
  }

  authServer() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      registration_endpoint: `${this.issuer}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['boswellos'],
    };
  }

  // ---- dynamic client registration ----
  register(body: any): { status: number; body: unknown } {
    const uris: unknown = body?.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === 'string' && isOkRedirect(u))) {
      return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris must be https URLs or loopback/custom-scheme URIs' } };
    }
    const name = typeof body?.client_name === 'string' ? body.client_name.slice(0, 80) : 'MCP client';
    const client_id = this.seal({ t: 'client', exp: this.now() + 365 * 86400, ru: uris, nm: name });
    return {
      status: 201,
      body: {
        client_id,
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
    };
  }

  // ---- authorize ----
  private checkAuthorize(q: URLSearchParams): { error: string } | { client: Sealed; redirect: string; challenge: string; state: string } {
    const client = this.open(q.get('client_id') ?? '', 'client');
    if (!client) return { error: 'Unknown or expired client. Remove the connector and add it again.' };
    const redirect = q.get('redirect_uri') ?? '';
    if (!(client.ru as string[]).includes(redirect)) return { error: 'redirect_uri does not match the registered client.' };
    if (q.get('response_type') !== 'code') return { error: 'response_type must be code.' };
    const challenge = q.get('code_challenge') ?? '';
    if (!challenge || (q.get('code_challenge_method') ?? 'S256') !== 'S256') return { error: 'PKCE (S256) is required.' };
    return { client, redirect, challenge, state: q.get('state') ?? '' };
  }

  authorizePage(q: URLSearchParams, message = ''): { status: number; html: string } {
    const c = this.checkAuthorize(q);
    if ('error' in c) return { status: 400, html: page('Cannot sign in', `<p>${esc(c.error)}</p>`) };
    const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope']
      .map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`)
      .join('');
    return {
      status: message ? 401 : 200,
      html: page(
        'Connect to BoswellOS',
        `<p><b>${esc(String(c.client.nm))}</b> wants to read and write BoswellOS as one of your bots.</p>
         ${message ? `<p class="err">${esc(message)}</p>` : ''}
         <form method="post" action="/authorize">${hidden}
         <label>Bot key<input name="bot_key" type="password" autocomplete="off" autofocus required placeholder="paste a BoswellOS bot key"></label>
         <button type="submit">Allow</button></form>
         <p class="small">The key is checked, sealed into a token for this app, and never stored on the server. Revoke the bot to cut the app off.</p>`,
      ),
    };
  }

  async authorizeSubmit(form: URLSearchParams, ip: string): Promise<{ status: number; html?: string; location?: string }> {
    const c = this.checkAuthorize(form);
    if ('error' in c) return { status: 400, html: page('Cannot sign in', `<p>${esc(c.error)}</p>`) };
    const f = this.fails.get(ip);
    if (f && f.reset > Date.now() && f.n >= 8) {
      return { status: 429, html: page('Too many tries', '<p>Wait a few minutes and try again.</p>') };
    }
    const botKey = (form.get('bot_key') ?? '').trim();
    if (!botKey || !(await this.validateBotKey(botKey))) {
      const cur = f && f.reset > Date.now() ? f : { n: 0, reset: Date.now() + 10 * 60_000 };
      cur.n += 1;
      this.fails.set(ip, cur);
      const r = this.authorizePage(form, 'That bot key was not accepted.');
      return { status: r.status, html: r.html };
    }
    const code = this.seal({ t: 'code', exp: this.now() + CODE_TTL_S, bk: botKey, ch: c.challenge, ru: c.redirect, ci: form.get('client_id') });
    const u = new URL(c.redirect);
    u.searchParams.set('code', code);
    if (c.state) u.searchParams.set('state', c.state);
    return { status: 302, location: u.toString() };
  }

  // ---- token ----
  token(form: URLSearchParams): { status: number; body: unknown } {
    const err = (error: string, error_description = '') => ({ status: 400, body: { error, error_description } });
    const grant = form.get('grant_type');
    let botKey: string;
    if (grant === 'authorization_code') {
      const code = this.open(form.get('code') ?? '', 'code');
      if (!code) return err('invalid_grant', 'code is invalid or expired');
      if (code.ru !== form.get('redirect_uri') || code.ci !== form.get('client_id')) return err('invalid_grant', 'redirect_uri or client mismatch');
      const verifier = form.get('code_verifier') ?? '';
      const want = Buffer.from(String(code.ch));
      const got = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
      if (!verifier || want.length !== got.length || !timingSafeEqual(want, got)) return err('invalid_grant', 'PKCE check failed');
      botKey = String(code.bk);
    } else if (grant === 'refresh_token') {
      const r = this.open(form.get('refresh_token') ?? '', 'refresh');
      if (!r) return err('invalid_grant', 'refresh token is invalid or expired');
      botKey = String(r.bk);
    } else {
      return err('unsupported_grant_type');
    }
    const now = this.now();
    return {
      status: 200,
      body: {
        access_token: TOKEN_PREFIX + this.seal({ t: 'access', exp: now + ACCESS_TTL_S, bk: botKey }),
        token_type: 'Bearer',
        expires_in: ACCESS_TTL_S,
        refresh_token: this.seal({ t: 'refresh', exp: now + REFRESH_TTL_S, bk: botKey }),
        scope: 'boswellos',
      },
    };
  }
}

function isOkRedirect(u: string): boolean {
  try {
    const p = new URL(u);
    if (p.hash) return false;
    if (p.protocol === 'https:') return true;
    if (p.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(p.hostname);
    return !['javascript:', 'data:', 'file:', 'http:'].includes(p.protocol);
  } catch {
    return false;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

function page(title: string, inner: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px system-ui,sans-serif;max-width:30rem;margin:12vh auto;padding:0 1.2rem;color:#222}label{display:block;margin:1rem 0}input[name=bot_key]{display:block;width:100%;padding:.6rem;margin-top:.3rem;font-size:1rem;box-sizing:border-box}button{padding:.6rem 1.4rem;font-size:1rem;background:#222;color:#fff;border:0;border-radius:6px}.err{color:#a11}.small{color:#666;font-size:.85rem}</style></head>
<body><h1>${esc(title)}</h1>${inner}</body></html>`;
}
