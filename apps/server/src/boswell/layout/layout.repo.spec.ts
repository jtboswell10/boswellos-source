// BoswellOS layout (AGPL-3.0).
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { fakeDb } from '../search/fake-db';
import { LayoutRepo } from './layout.repo';

function build(answer?: () => any[]) {
  const { db, seen } = fakeDb(answer);
  const members = new (SpaceMemberRepo as any)(db);
  return { repo: new LayoutRepo(db as any, members), seen };
}

describe('LayoutRepo', () => {
  it('merges into the layout key alone, with the values bound', async () => {
    const { repo, seen } = build();
    await repo.mergeUserLayout('u1', 'w1', { hidden: ["x'); drop table users;--"] });
    await repo.setStartPageId('w1', null);
    const patches = [`{"hidden":["x'); drop table users;--"]}`, '{"startPageId":null}'];
    seen.forEach((q, i) => {
      expect(q.sql).toContain(
        `"settings" = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('layout',`,
      );
      expect(q.sql).not.toContain('drop table');
      expect(q.parameters[0]).toBe(patches[i]);
    });
    expect(seen[0].sql).toMatch(/^update "users" .* where "id" = \$2 and "workspace_id" = \$3$/);
    expect(seen[1].sql).toMatch(/^update "workspaces" .* where "id" = \$2$/);
  });

  it('reads what is stored, or nothing', async () => {
    const settings = { ai: 1, layout: { pinned: ['s1'], startPageId: 'p1' } };
    const { repo } = build(() => [{ settings }]);
    expect(await repo.findUserLayout('u1', 'w1')).toEqual(settings.layout);
    expect(await repo.findStartPageId('w1')).toBe('p1');
    const empty = build(() => [{ settings: null }]).repo;
    expect(await empty.findUserLayout('u1', 'w1')).toEqual({});
    expect(await empty.findStartPageId('w1')).toBeNull();
  });

  it("suggests at most 8 of the person's own active spaces, busiest first", async () => {
    const { repo, seen } = build(() => [{ id: 's2' }, { id: 's1' }]);
    expect(await repo.findSuggestedSpaceIds('u1', 'w1')).toEqual(['s2', 's1']);
    const [{ sql, parameters }] = seen;
    expect(sql).toContain('"spaces"."id" in (select "spaces"."id" from "space_members"');
    expect(sql).toContain('"spaces"."archived_at" is null');
    expect(sql).toMatch(/order by count\(pages\.id\) filter .* desc, max\(.*\) desc nulls last/);
    expect(parameters[parameters.length - 1]).toBe(8);
  });
});
