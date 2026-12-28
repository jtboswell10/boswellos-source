/* BoswellOS bot key CLI (AGPL-3.0).
 *
 *   boswell:bot create --name Claude [--scopes read,write] [--spaces general,family]
 *                      [--space-role writer|reader|admin] [--email x@y] [--expires-in 365d]
 *                      [--key-name "Claude on merlin"] [--workspace <id>] [--json]
 *   boswell:bot list [--workspace <id>]
 *   boswell:bot revoke --key <apiKeyId>
 *
 * A bot is a real Docmost user (role member, no password, no default group),
 * so its name shows in page history and contributors. It sees only the
 * spaces it is added to. The token is printed once and never stored.
 *
 * Dev:  pnpm --filter server boswell:bot create --name Claude
 * Prod: docker exec <app> node dist/boswell/cli/bot.js create --name Claude
 */
import * as dotenv from 'dotenv';
import { Kysely, sql } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import { JwtService } from '@nestjs/jwt';
import postgres = require('postgres');
import { envPath, normalizePostgresUrl } from '../../common/helpers';

dotenv.config({ path: envPath, quiet: true } as any);

type Args = Record<string, string | boolean>;

export function parseArgs(argv: string[]): { cmd: string; args: Args } {
  const [cmd, ...rest] = argv;
  const args: Args = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
  return { cmd: cmd ?? 'help', args };
}

export function parseScopes(value: unknown): ('read' | 'write')[] {
  const raw = typeof value === 'string' ? value : 'read,write';
  const scopes = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const s of scopes) {
    if (s !== 'read' && s !== 'write') throw new Error(`Unknown scope "${s}"`);
  }
  const set = new Set(scopes as ('read' | 'write')[]);
  if (set.has('write')) set.add('read');
  if (set.size === 0) throw new Error('At least one scope is required');
  return ['read', 'write'].filter((s) => set.has(s as any)) as any;
}

export function botEmail(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'bot'}-bot@bots.boswellos.local`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(msg: string): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
}

async function resolveWorkspace(db: Kysely<any>, args: Args) {
  if (typeof args.workspace === 'string') {
    const ws = await db
      .selectFrom('workspaces')
      .select(['id', 'name'])
      .where('id', '=', args.workspace)
      .executeTakeFirst();
    if (!ws) fail(`workspace ${args.workspace} not found`);
    return ws;
  }
  const all = await db
    .selectFrom('workspaces')
    .select(['id', 'name'])
    .where('deleted_at', 'is', null)
    .execute();
  if (all.length === 0) fail('no workspace yet; finish Docmost setup first');
  if (all.length > 1) fail('several workspaces; pass --workspace <id>');
  return all[0];
}

async function create(db: Kysely<any>, args: Args) {
  if (typeof args.name !== 'string' || !args.name.trim())
    fail('--name is required');
  const appSecret = process.env.APP_SECRET;
  if (!appSecret || appSecret.length < 32) fail('APP_SECRET is not set');

  const scopes = parseScopes(args.scopes);
  const name = args.name.trim();
  const displayName = name.endsWith('(bot)') ? name : `${name} (bot)`;
  const email = (
    typeof args.email === 'string' ? args.email : botEmail(name)
  ).toLowerCase();
  const spaceRole =
    typeof args['space-role'] === 'string'
      ? args['space-role']
      : scopes.includes('write')
        ? 'writer'
        : 'reader';
  if (!['reader', 'writer', 'admin'].includes(spaceRole))
    fail('--space-role must be reader, writer or admin');

  const ws = await resolveWorkspace(db, args);

  const result = await db.transaction().execute(async (trx) => {
    let user = await trx
      .selectFrom('users')
      .select(['id', 'name', 'deactivated_at', 'deleted_at'])
      .where('email', '=', email)
      .where('workspace_id', '=', ws.id)
      .executeTakeFirst();

    let createdUser = false;
    if (!user) {
      user = await trx
        .insertInto('users')
        .values({
          name: displayName,
          email,
          password: null,
          role: 'member',
          workspace_id: ws.id,
          locale: 'en-US',
          email_verified_at: new Date(),
        })
        .returning(['id', 'name', 'deactivated_at', 'deleted_at'])
        .executeTakeFirstOrThrow();
      createdUser = true;
    } else if (user.deactivated_at || user.deleted_at) {
      fail(`bot user ${email} is deactivated or deleted; reactivate it first`);
    }

    const spaces: { id: string; slug: string; role: string }[] = [];
    const wanted =
      typeof args.spaces === 'string'
        ? args.spaces.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    for (const ref of wanted) {
      const space = await trx
        .selectFrom('spaces')
        .select(['id', 'slug'])
        .where('workspace_id', '=', ws.id)
        .where('deleted_at', 'is', null)
        .where((eb) =>
          UUID_RE.test(ref)
            ? eb('id', '=', ref)
            : eb(sql`lower(slug)`, '=', ref.toLowerCase()),
        )
        .executeTakeFirst();
      if (!space) fail(`space "${ref}" not found`);

      const existing = await trx
        .selectFrom('space_members')
        .select(['id'])
        .where('space_id', '=', space.id)
        .where('user_id', '=', user.id)
        .executeTakeFirst();
      if (existing) {
        await trx
          .updateTable('space_members')
          .set({ role: spaceRole, updated_at: new Date() })
          .where('id', '=', existing.id)
          .execute();
      } else {
        await trx
          .insertInto('space_members')
          .values({ space_id: space.id, user_id: user.id, role: spaceRole })
          .execute();
      }
      spaces.push({ id: space.id, slug: space.slug, role: spaceRole });
    }

    let expiresAt: Date | null = null;
    let expiresIn: string | undefined;
    if (typeof args['expires-in'] === 'string') {
      expiresIn = args['expires-in'];
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ms = require('ms');
      const span = ms(expiresIn);
      if (!Number.isFinite(span) || span <= 0) fail('bad --expires-in');
      expiresAt = new Date(Date.now() + span);
    }

    const key = await trx
      .insertInto('api_keys')
      .values({
        name:
          typeof args['key-name'] === 'string'
            ? args['key-name']
            : `${displayName} ${scopes.includes('write') ? 'read-write' : 'read-only'}`,
        creator_id: user.id,
        workspace_id: ws.id,
        expires_at: expiresAt,
        scopes: sql`${JSON.stringify(scopes)}::text::jsonb`,
      })
      .returning(['id', 'name'])
      .executeTakeFirstOrThrow();

    return { user, createdUser, spaces, key, expiresAt, expiresIn };
  });

  const jwt = new JwtService({ secret: appSecret });
  const token = jwt.sign(
    {
      sub: result.user.id,
      apiKeyId: result.key.id,
      workspaceId: ws.id,
      type: 'api_key',
    },
    {
      issuer: 'Docmost',
      ...(result.expiresIn ? { expiresIn: result.expiresIn as any } : {}),
    },
  );

  const summary = {
    workspaceId: ws.id,
    botUserId: result.user.id,
    botName: result.user.name,
    botEmail: email,
    createdUser: result.createdUser,
    apiKeyId: result.key.id,
    keyName: result.key.name,
    scopes,
    spaces: result.spaces,
    expiresAt: result.expiresAt,
    token,
  };

  if (args.json) {
    process.stdout.write(JSON.stringify(summary) + '\n');
    return;
  }
  const lines = [
    `Bot:      ${summary.botName} <${summary.botEmail}>${summary.createdUser ? ' (new)' : ''}`,
    `Key:      ${summary.keyName} (${summary.apiKeyId})`,
    `Scopes:   ${scopes.join(', ')}`,
    `Spaces:   ${result.spaces.map((s) => `${s.slug}=${s.role}`).join(', ') || '(none added)'}`,
    `Expires:  ${summary.expiresAt ? summary.expiresAt.toISOString() : 'never (revoke with: boswell:bot revoke --key <id>)'}`,
    '',
    'Token (shown once, store it now):',
    token,
  ];
  process.stdout.write(lines.join('\n') + '\n');
}

async function list(db: Kysely<any>, args: Args) {
  const ws = await resolveWorkspace(db, args);
  const rows = await db
    .selectFrom('api_keys as k')
    .innerJoin('users as u', 'u.id', 'k.creator_id')
    .select([
      'k.id',
      'k.name',
      'k.scopes',
      'k.created_at',
      'k.last_used_at',
      'k.expires_at',
      'k.deleted_at',
      'u.name as user_name',
      'u.email',
    ])
    .where('k.workspace_id', '=', ws.id)
    .orderBy('k.created_at', 'asc')
    .execute();
  for (const r of rows) {
    const state = r.deleted_at ? 'REVOKED' : 'active';
    process.stdout.write(
      `${r.id}  ${state.padEnd(7)}  ${String(r.user_name).padEnd(20)}  ${JSON.stringify(r.scopes)}  last used ${r.last_used_at ? new Date(r.last_used_at).toISOString() : 'never'}  "${r.name}"\n`,
    );
  }
  if (rows.length === 0) process.stdout.write('no API keys\n');
}

async function revoke(db: Kysely<any>, args: Args) {
  if (typeof args.key !== 'string' || !UUID_RE.test(args.key))
    fail('--key <apiKeyId> is required');
  const res = await db
    .updateTable('api_keys')
    .set({ deleted_at: new Date(), updated_at: new Date() })
    .where('id', '=', args.key)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  process.stdout.write(
    Number(res.numUpdatedRows) > 0 ? `revoked ${args.key}\n` : 'no active key with that id\n',
  );
}

async function main() {
  const { cmd, args } = parseArgs(process.argv.slice(2));
  if (!['create', 'list', 'revoke'].includes(cmd)) {
    process.stdout.write(
      'usage: boswell:bot create --name <Name> [--scopes read,write] [--spaces a,b] [--space-role writer]\n' +
        '       boswell:bot list\n' +
        '       boswell:bot revoke --key <apiKeyId>\n',
    );
    process.exit(cmd === 'help' ? 0 : 1);
  }
  if (!process.env.DATABASE_URL) fail('DATABASE_URL is not set');
  const pg = postgres(normalizePostgresUrl(process.env.DATABASE_URL), {
    max: 1,
    onnotice: () => {},
  });
  const db = new Kysely<any>({ dialect: new PostgresJSDialect({ postgres: pg }) });
  try {
    if (cmd === 'create') await create(db, args);
    if (cmd === 'list') await list(db, args);
    if (cmd === 'revoke') await revoke(db, args);
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main().catch((err) => fail(err?.message ?? String(err)));
}
