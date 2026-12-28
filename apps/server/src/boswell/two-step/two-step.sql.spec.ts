// BoswellOS two-step sign-in (AGPL-3.0).
// The SQL itself cannot run here, so these look at what is sent: the row lock,
// the conditions, and values bound as parameters rather than spliced in.
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { SqlTwoStepTx } from './two-step.repo';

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

const U = '0192a0b4-0000-7000-8000-000000000001';

describe('TwoStep SQL', () => {
  it('locks the person\'s two-step row (FOR UPDATE) after making it if missing', async () => {
    const { db, queries } = dbWithLog([{ lastUsedStep: '58000000', failedAttempts: 2, windowStartedAt: null, lockedUntil: null }]);
    const state = await new SqlTwoStepTx(db as any).lockState(U);
    expect(queries[0].sql).toContain('INSERT INTO boswell_two_step');
    expect(queries[0].sql).toContain('ON CONFLICT (user_id) DO NOTHING');
    expect(queries[1].sql).toContain('FROM boswell_two_step WHERE user_id = $1 FOR UPDATE');
    expect(queries[1].parameters).toEqual([U]);
    expect(state).toEqual({ lastUsedStep: 58000000, failedAttempts: 2, windowStartedAt: null, lockedUntil: null });
  });

  it('locks the user_mfa row too, so a recovery code cannot be used twice', async () => {
    const { db, queries } = dbWithLog([{ secret: 'enc', isEnabled: true, backupCodes: ['h1'] }]);
    const row = await new SqlTwoStepTx(db as any).lockMfa(U);
    expect(queries[0].sql).toContain('FROM user_mfa WHERE user_id = $1 FOR UPDATE');
    expect(row).toEqual({ secret: 'enc', isEnabled: true, backupCodes: ['h1'] });
  });

  it('starting never overwrites a row that is already on', async () => {
    const { db, queries } = dbWithLog([]);
    expect(await new SqlTwoStepTx(db as any).startPending(U, 'w', 'ciphertext')).toBe(false);
    expect(queries[0].sql).toContain('ON CONFLICT (user_id) DO UPDATE');
    expect(queries[0].sql).toContain('WHERE user_mfa.is_enabled IS NOT TRUE');
    expect(queries[0].parameters).toContain('ciphertext');
  });

  it('recovery code hashes and the secret are bound parameters, not spliced in', async () => {
    const { db, queries } = dbWithLog();
    await new SqlTwoStepTx(db as any).activate(U, ['hash-one', 'hash-two']);
    expect(queries[0].sql).toContain('ARRAY[$1, $2]::text[]');
    expect(queries[0].sql).not.toContain('hash-one');
    expect(queries[0].parameters.slice(0, 2)).toEqual(['hash-one', 'hash-two']);
  });
});
