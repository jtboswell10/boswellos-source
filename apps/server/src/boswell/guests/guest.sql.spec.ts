// BoswellOS page sharing (AGPL-3.0).
// The SQL itself cannot run here, so these look at what is sent: the right
// conditions, and values bound as parameters rather than spliced in.
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { GuestAccessService } from './guest-access.service';
import { GuestRepo } from './guest.repo';

const G = '0192a0b4-0000-7000-8000-000000000001';
const S = '0192a0b4-0000-7000-8000-000000000002';
const P = '0192a0b4-0000-7000-8000-000000000003';
const W = '0192a0b4-0000-7000-8000-000000000004';

function dbWithLog(rows: unknown[] = []) {
  const queries: { sql: string; parameters: readonly unknown[] }[] = [];
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => {
        const driver = new DummyDriver();
        driver.acquireConnection = async () =>
          ({ executeQuery: async () => ({ rows }), streamQuery: async function* () {} }) as any;
        return driver;
      },
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (e) => {
      if (e.level === 'query') queries.push({ sql: e.query.sql.replace(/\s+/g, ' '), parameters: e.query.parameters });
    },
  });
  return { db, queries };
}

describe('GuestAccessService SQL', () => {
  it('a session only opens the grant named in the URL, and only while everything is live', async () => {
    const { db, queries } = dbWithLog();
    await new GuestAccessService(db as any).findLiveBySessionHash(G, W, 'hash-of-token');
    const q = queries[0];
    expect(q.sql).toContain('ss.grant_id = $2');
    expect(q.sql).toContain('g.id = $3');
    expect(q.sql).toContain('ss.revoked_at IS NULL');
    expect(q.sql).toContain('ss.expires_at > now()');
    expect(q.sql).toContain('g.revoked_at IS NULL');
    expect(q.sql).toContain('p.deleted_at IS NULL');
    expect(q.sql).toContain('p.is_base = false');
    expect(q.sql).toContain('g.workspace_id = ');
    expect(q.sql).toContain("'sharing'");
    expect(q.parameters).toEqual(expect.arrayContaining(['hash-of-token', G, W]));
    expect(q.sql).not.toContain('hash-of-token');
  });

  it('does not even query for something that is not a uuid', async () => {
    const { db, queries } = dbWithLog();
    const svc = new GuestAccessService(db as any);
    expect(await svc.findLiveBySessionHash('x; drop table pages', W, 'h')).toBeNull();
    expect(await svc.findLiveGrant('nope', W)).toBeNull();
    expect(await svc.checkCollabGuest({ sessionId: 'a', grantId: G, pageId: P, workspaceId: W })).toBeNull();
    expect(queries).toHaveLength(0);
  });

  it('the collaboration check needs the edit role, this page and a live session', async () => {
    const { db, queries } = dbWithLog();
    await new GuestAccessService(db as any).checkCollabGuest({ sessionId: S, grantId: G, pageId: P, workspaceId: W });
    const q = queries[0];
    expect(q.sql).toContain("g.role = 'edit'");
    expect(q.sql).toContain('p.is_locked = false');
    expect(q.sql).toMatch(/AND NOT\s+COALESCE\(p\.content @\?.*microsoftFile/);
    expect(q.sql).toContain('g.page_id = ');
    expect(q.sql).toContain('ss.grant_id = ');
    expect(q.sql).toContain('ss.revoked_at IS NULL');
    expect(q.sql).toContain('g.revoked_at IS NULL');
    expect(q.parameters).toEqual(expect.arrayContaining([S, G, P, W]));
  });

  it('a link lookup needs a live grant on a shareable page', async () => {
    const { db, queries } = dbWithLog();
    await new GuestAccessService(db as any).findLiveGrant(G, W);
    expect(queries[0].sql).toContain('g.revoked_at IS NULL');
    expect(queries[0].sql).toContain('p.deleted_at IS NULL');
  });
});

describe('GuestRepo SQL', () => {
  const repo = (rows?: unknown[]) => {
    const l = dbWithLog(rows);
    // executeTx calls db.transaction(); the dummy driver supports it
    return { repo: new GuestRepo(l.db as any, {} as any), queries: l.queries };
  };

  it('counts a try in one conditional UPDATE that re-checks unused, unexpired and under five', async () => {
    const { repo: r, queries } = repo();
    await r.countAttempt(G);
    expect(queries).toHaveLength(1);
    const sql = queries[0].sql.trim();
    expect(sql.startsWith('UPDATE boswell_guest_codes SET attempts = attempts + 1')).toBe(true);
    expect(sql).toMatch(/consumed_at IS NULL AND expires_at > now\(\) AND attempts < \$\d+ RETURNING/);
    expect(sql).toContain('RETURNING id, code_hash');
    expect(queries[0].parameters).toEqual([G, 5, 5]);
  });

  it('uses a code once: the update is conditional on it being unused', async () => {
    const { repo: r, queries } = repo([{ id: S }]);
    await r.consumeCodeAndCreateSession({ grantId: G, linkVersion: 1, codeId: S, tokenHash: 'h', expiresAt: new Date() });
    const all = queries.map((q) => q.sql);
    expect(all.some((s) => s.includes('SET consumed_at = now()') && s.includes('consumed_at IS NULL') && s.includes('expires_at > now()'))).toBe(true);
  });

  it('opens no session when the link changed while the code was being checked', async () => {
    const { repo: r, queries } = repo();
    const ok = await r.consumeCodeAndCreateSession({ grantId: G, linkVersion: 1, codeId: S, tokenHash: 'h', expiresAt: new Date() });
    expect(ok).toBe(false);
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toContain('revoked_at IS NULL AND link_version = $2 FOR UPDATE');
  });

  it('counts wrong tries from the codes table', async () => {
    const { repo: r, queries } = repo();
    await r.wrongAttemptsToday(G);
    expect(queries[0].sql).toContain('SUM(attempts');
    expect(queries[0].sql).toContain("interval '1 day'");
  });

  it('locks the grant row first, so two requests cannot both pass the limit', async () => {
    const { repo: r, queries } = repo();
    // the dummy driver finds no grant, so nothing is stored and the answer is "gone"
    expect(await r.issueCode({ grantId: G, codeId: S, codeHash: 'h', expiresAt: new Date() })).toBe('gone');
    expect(queries[0].sql).toContain('FROM boswell_guest_grants');
    expect(queries[0].sql).toContain('FOR UPDATE');
    expect(queries).toHaveLength(1);
  });

  it('a new link or a removal kills sessions and codes in the same go', async () => {
    const { repo: r, queries } = repo();
    await r.revoke(G, S);
    const all = queries.map((q) => q.sql).join('\n');
    expect(all).toContain('UPDATE boswell_guest_grants SET revoked_at = now()');
    expect(all).toContain('UPDATE boswell_guest_sessions SET revoked_at = now()');
    expect(all).toContain('UPDATE boswell_guest_codes SET expires_at');
  });
});
