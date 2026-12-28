// BoswellOS MCP server (AGPL-3.0). Stateless streamable HTTP at /mcp.
// Callers authenticate with their Docmost bot key:
//   Authorization: Bearer <bot key>
// The key is forwarded to Docmost on every call; this server stores nothing.
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { DocmostClient } from './docmost.js';
import { registerTools } from './tools.js';
import { OAuth } from './oauth.js';

const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOST ?? '0.0.0.0';
const DOCMOST_URL = process.env.DOCMOST_URL ?? 'http://127.0.0.1:3000';
const MAX_BODY = 4 * 1024 * 1024;
const VERSION = '0.1.0';

function bearer(headers: Headers): string | null {
  const h = headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

// OAuth front door for clients that cannot send a header (Claude Duet,
// claude.ai connectors). Off unless OAUTH_SECRET and OAUTH_ISSUER are set.
const oauth =
  process.env.OAUTH_SECRET && process.env.OAUTH_ISSUER
    ? new OAuth(process.env.OAUTH_SECRET, process.env.OAUTH_ISSUER.replace(/\/+$/, ''), async (key) => {
        try {
          await new DocmostClient(DOCMOST_URL, key).post('/spaces', { limit: 1 });
          return true;
        } catch {
          return false;
        }
      })
    : null;

/** Raw bot key, or the bot key sealed inside an OAuth access token. */
function botKeyFrom(headers: Headers): string | null {
  const b = bearer(headers);
  if (!b) return null;
  return (oauth && oauth.botKeyFromAccessToken(b)) || (b.startsWith('bosat_') ? null : b);
}

const handler = createMcpHandler((ctx) => {
  const server = new McpServer({ name: 'boswellos', version: VERSION });
  const token = ctx.requestInfo ? botKeyFrom(ctx.requestInfo.headers) : null;
  registerTools(server, new DocmostClient(DOCMOST_URL, token ?? ''));
  return server;
});

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function toRequest(req: IncomingMessage, body: Buffer): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const url = `http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`;
  const method = req.method ?? 'GET';
  return new Request(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
  });
}

async function send(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  response.headers.forEach((v, k) => res.setHeader(k, v));
  if (!response.body) return res.end();
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(value);
  }
  res.end();
}

function json(res: ServerResponse, status: number, value: unknown, extra: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...extra });
  res.end(JSON.stringify(value));
}

const httpServer = createServer(async (req, res) => {
  try {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health') return json(res, 200, { ok: true, version: VERSION });
    if (oauth && path !== '/mcp') {
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      const noStore = { 'cache-control': 'no-store' };
      if (path === '/.well-known/oauth-protected-resource' || path.startsWith('/.well-known/oauth-protected-resource/'))
        return json(res, 200, oauth.protectedResource());
      if (path === '/.well-known/oauth-authorization-server' || path.startsWith('/.well-known/oauth-authorization-server/'))
        return json(res, 200, oauth.authServer());
      if (path === '/register' && req.method === 'POST') {
        let parsed: any = null;
        try {
          parsed = JSON.parse((await readBody(req)).toString('utf8'));
        } catch {
          // falls through to a 400 below
        }
        const r = oauth.register(parsed);
        return json(res, r.status, r.body, noStore);
      }
      if (path === '/authorize' && req.method === 'GET') {
        const r = oauth.authorizePage(q);
        res.writeHead(r.status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', ...noStore });
        return res.end(r.html);
      }
      if (path === '/authorize' && req.method === 'POST') {
        const form = new URLSearchParams((await readBody(req)).toString('utf8'));
        const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
        const r = await oauth.authorizeSubmit(form, ip);
        if (r.location) {
          res.writeHead(302, { location: r.location, ...noStore });
          return res.end();
        }
        res.writeHead(r.status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', ...noStore });
        return res.end(r.html);
      }
      if (path === '/token' && req.method === 'POST') {
        const r = oauth.token(new URLSearchParams((await readBody(req)).toString('utf8')));
        return json(res, r.status, r.body, noStore);
      }
    }
    if (path !== '/mcp') return json(res, 404, { error: 'not found' });

    const body = await readBody(req);
    const request = toRequest(req, body);
    if (!botKeyFrom(request.headers)) {
      return json(
        res,
        401,
        { error: 'Send your BoswellOS bot key as: Authorization: Bearer <key>' },
        {
          'www-authenticate': oauth
            ? `Bearer realm="boswellos", resource_metadata="${oauth.issuer}/.well-known/oauth-protected-resource"`
            : 'Bearer realm="boswellos"',
        },
      );
    }
    await send(res, await handler.fetch(request));
  } catch (err: any) {
    if (!res.headersSent) json(res, err?.status ?? 500, { error: err?.message ?? 'internal error' });
    else res.end();
  }
});

httpServer.listen(PORT, HOST, () => {
  console.log(`BoswellOS MCP listening on http://${HOST}:${PORT}/mcp -> ${DOCMOST_URL}`);
});

const shutdown = () => {
  httpServer.close();
  handler.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
