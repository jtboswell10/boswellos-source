// BoswellOS layout (AGPL-3.0).
import { fakeDb } from '../search/fake-db';
import { down, up } from '../migrations/20261231T000000-boswell-private-space-name';

describe('the private space rename', () => {
  it('touches only personal spaces that still have the name we gave them', async () => {
    const { db, seen } = fakeDb();
    await up(db);
    await down(db);
    expect(seen.map((q) => q.sql).filter((q) => q.startsWith('UPDATE'))).toEqual([
      "UPDATE spaces SET name = 'My private space' WHERE is_personal = true AND name = 'Private'",
      "UPDATE spaces SET name = 'Private' WHERE is_personal = true AND name = 'My private space'",
    ]);
  });
});
