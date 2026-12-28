// BoswellOS connectors (AGPL-3.0). Test helper: a Kysely that records every
// query and answers from a script.
import {
  CompiledQuery,
  DatabaseConnection,
  Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  CamelCasePlugin,
  QueryResult,
} from 'kysely';

export interface Recorded {
  sql: string;
  parameters: readonly unknown[];
}

export function fakeDb(
  answer: (q: Recorded) => any[] = () => [],
  opts: { camel?: boolean } = {},
) {
  const seen: Recorded[] = [];
  class Conn implements DatabaseConnection {
    async executeQuery<R>(q: CompiledQuery): Promise<QueryResult<R>> {
      const rec = { sql: q.sql.replace(/\s+/g, ' ').trim(), parameters: q.parameters };
      seen.push(rec);
      return { rows: answer(rec) as R[] };
    }
    // eslint-disable-next-line require-yield
    async *streamQuery(): AsyncIterableIterator<any> {
      throw new Error('not supported');
    }
  }
  const driver: Driver = {
    init: async () => undefined,
    acquireConnection: async () => new Conn(),
    beginTransaction: async () => undefined,
    commitTransaction: async () => undefined,
    rollbackTransaction: async () => undefined,
    releaseConnection: async () => undefined,
    destroy: async () => undefined,
  };
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: opts.camel === false ? [] : [new CamelCasePlugin()],
  });
  return { db, seen };
}
