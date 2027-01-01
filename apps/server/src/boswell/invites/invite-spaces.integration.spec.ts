// BoswellOS layout (AGPL-3.0).
// Runs against a throwaway, migrated Postgres named by
// INVITE_SPACES_TEST_DATABASE_URL; skipped without one.
import { CamelCasePlugin, Kysely } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres = require('postgres');
import type { DbInterface } from '@docmost/db/types/db.interface';
import { GroupRepo } from '@docmost/db/repos/group/group.repo';
import { GroupUserRepo } from '@docmost/db/repos/group/group-user.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceInvitationService } from '../../core/workspace/services/workspace-invitation.service';
import { up } from '../migrations/20261231T010000-boswell-invitation-spaces';
import { InviteSpacesService } from './invite-spaces.service';

const databaseUrl = process.env.INVITE_SPACES_TEST_DATABASE_URL;

(databaseUrl ? describe : describe.skip)(
  'invitation spaces in PostgreSQL',
  () => {
    let db: Kysely<DbInterface>;
    let service: WorkspaceInvitationService;
    let inviteSpaces: InviteSpacesService;
    let workspace: any;
    let inviter: any;
    let everyone: string;

    beforeAll(async () => {
      db = new Kysely<DbInterface>({
        dialect: new PostgresJSDialect({
          postgres: postgres(databaseUrl, { max: 3, onnotice: () => {} }),
        }),
        plugins: [new CamelCasePlugin()],
      });
      await up(db);
      await up(db);
    });
    afterAll(() => db?.destroy());

    beforeEach(async () => {
      workspace = await db
        .insertInto('workspaces')
        .values({ name: 'Family' })
        .returningAll()
        .executeTakeFirstOrThrow();
      inviter = await db
        .insertInto('users')
        .values({
          email: 'grace@invite.test',
          name: 'Grace',
          role: 'owner',
          workspaceId: workspace.id,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      everyone = await seedGroup('Everyone', true);

      const groupRepo = new GroupRepo(db as any);
      const userRepo = new UserRepo(db as any);
      inviteSpaces = new InviteSpacesService(
        db as any,
        new SpaceMemberRepo(db as any, groupRepo, null, null),
      );
      service = new WorkspaceInvitationService(
        userRepo,
        new GroupUserRepo(db as any, groupRepo, userRepo),
        { sendToQueue: jest.fn() } as any,
        { getUrl: () => 'https://family.example.com' } as any,
        {} as any,
        { createSessionAndToken: async () => 'session' } as any,
        db as any,
        {} as any,
        { isCloud: () => false } as any,
        { log: jest.fn() } as any,
        {
          assertSeatsAvailable: jest.fn(),
          assertSeatForNewMember: jest.fn(),
        } as any,
        inviteSpaces,
      );
    });
    afterEach(async () => {
      // Memberships point at whoever added them, so spaces go first.
      await db
        .deleteFrom('spaces')
        .where('workspaceId', '=', workspace.id)
        .execute();
      await db
        .deleteFrom('workspaces')
        .where('id', '=', workspace.id)
        .execute();
    });

    async function seedGroup(name: string, isDefault = false) {
      const row = await db
        .insertInto('groups')
        .values({ name, isDefault, workspaceId: workspace.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    }

    async function seedSpace(
      name: string,
      opts: { role?: string; groupId?: string; values?: object } = {},
    ) {
      const { id } = await db
        .insertInto('spaces')
        .values({
          name,
          slug: `s${Math.random().toString(36).slice(2)}`,
          workspaceId: workspace.id,
          ...opts.values,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (opts.role) {
        await db
          .insertInto('spaceMembers')
          .values({ spaceId: id, userId: inviter.id, role: opts.role })
          .execute();
      }
      if (opts.groupId) {
        await db
          .insertInto('spaceMembers')
          .values({ spaceId: id, groupId: opts.groupId, role: 'reader' })
          .execute();
      }
      return id;
    }

    const invite = (extra: object = {}) =>
      service.createInvitation(
        {
          emails: ['ada@invite.test'],
          role: 'member',
          groupIds: [],
          ...extra,
        },
        workspace,
        inviter,
      );

    const invitation = () =>
      db
        .selectFrom('workspaceInvitations')
        .selectAll()
        .where('workspaceId', '=', workspace.id)
        .executeTakeFirst();

    const accept = async () => {
      const { id, token } = await invitation();
      return service.acceptInvitation(
        { invitationId: id, token, name: 'Ada', password: 'correct-horse' },
        workspace,
      );
    };

    const adasSpaces = () =>
      db
        .selectFrom('spaceMembers')
        .innerJoin('users', 'users.id', 'spaceMembers.userId')
        .select([
          'spaceMembers.spaceId',
          'spaceMembers.role',
          'spaceMembers.addedById',
        ])
        .where('users.email', '=', 'ada@invite.test')
        .where('users.workspaceId', '=', workspace.id)
        .execute();

    const chosenSpaces = async () =>
      (
        await db
          .selectFrom('boswellInvitationSpaces')
          .innerJoin(
            'workspaceInvitations',
            'workspaceInvitations.id',
            'boswellInvitationSpaces.invitationId',
          )
          .select(['spaceId', 'boswellInvitationSpaces.role'])
          .where('workspaceId', '=', workspace.id)
          .execute()
      ).map((row) => [row.spaceId, row.role]);

    it('adds the person to the chosen spaces and nothing else', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      await seedSpace('Money', { role: 'admin' });

      await invite({ spaceIds: [recipes] });
      await accept();

      expect(await adasSpaces()).toEqual([
        { spaceId: recipes, role: 'writer', addedById: inviter.id },
      ]);
      expect(await invitation()).toBeUndefined();
    });

    it('gives the role that was chosen', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      await invite({ spaceIds: [recipes], spaceRole: 'reader' });
      await accept();
      expect((await adasSpaces())[0].role).toBe('reader');
    });

    it('invites nobody when one of the spaces is not theirs to share', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      const work = await seedSpace('Work', { role: 'writer' });
      const secret = await seedSpace('Secret');
      const mine = await seedSpace('My private space', {
        role: 'admin',
        values: { isPersonal: true, creatorId: inviter.id },
      });

      for (const other of [work, secret]) {
        await expect(
          invite({ spaceIds: [recipes, other] }),
        ).rejects.toMatchObject({ status: 403 });
      }
      await expect(invite({ spaceIds: [recipes, mine] })).rejects.toMatchObject(
        { status: 400 },
      );
      expect(await invitation()).toBeUndefined();
    });

    it('accepts a manager whose right comes from a group, but not another workspace', async () => {
      const team = await seedGroup('Team');
      await db
        .insertInto('groupUsers')
        .values({ groupId: team, userId: inviter.id })
        .execute();
      const shared = await seedSpace('Shared');
      await db
        .insertInto('spaceMembers')
        .values({ spaceId: shared, groupId: team, role: 'admin' })
        .execute();

      expect(
        await inviteSpaces.assertCanGrant(inviter, workspace.id, [
          shared.toUpperCase(),
        ]),
      ).toEqual([shared]);
      await expect(
        inviteSpaces.assertCanGrant(inviter, inviter.id, [shared]),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('skips spaces archived or trashed since', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      const archived = await seedSpace('Old', { role: 'admin' });
      const trashed = await seedSpace('Gone', { role: 'admin' });
      await invite({ spaceIds: [recipes, archived, trashed] });
      await db
        .updateTable('spaces')
        .set({ archivedAt: new Date() })
        .where('id', '=', archived)
        .execute();
      await db
        .updateTable('spaces')
        .set({ deletedAt: new Date() })
        .where('id', '=', trashed)
        .execute();

      await accept();

      expect((await adasSpaces()).map((row) => row.spaceId)).toEqual([recipes]);
    });

    it('leaves no account behind when joining the spaces fails', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      await invite({ spaceIds: [recipes] });
      const join = jest
        .spyOn(inviteSpaces, 'joinSpaces')
        .mockImplementationOnce(async (trx, _invitation, userId) => {
          await trx
            .insertInto('spaceMembers')
            .values({ userId, spaceId: recipes, role: 'writer' })
            .execute();
          throw new Error('lost the connection');
        });

      await expect(accept()).rejects.toMatchObject({ status: 400 });

      expect(join).toHaveBeenCalled();
      expect(await adasSpaces()).toEqual([]);
      const users = await db
        .selectFrom('users')
        .select('email')
        .where('workspaceId', '=', workspace.id)
        .execute();
      expect(users.map((u) => u.email)).toEqual(['grace@invite.test']);
      expect(await chosenSpaces()).toEqual([[recipes, 'writer']]);

      // and the link still works
      await accept();
      expect(await adasSpaces()).toHaveLength(1);
    });

    it('replaces the spaces when an expired invitation is renewed, not while it is live', async () => {
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      const garden = await seedSpace('Garden', { role: 'admin' });

      expect(await invite({ spaceIds: [recipes] })).toEqual({ notInvited: [] });
      expect(await invite({ spaceIds: [garden] })).toEqual({
        notInvited: ['ada@invite.test'],
      });
      expect(await chosenSpaces()).toEqual([[recipes, 'writer']]);

      const expire = () =>
        db
          .updateTable('workspaceInvitations')
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where('workspaceId', '=', workspace.id)
          .execute();
      await expire();
      await invite({ spaceIds: [garden], spaceRole: 'reader' });
      expect(await chosenSpaces()).toEqual([[garden, 'reader']]);

      await expire();
      await invite();
      expect(await chosenSpaces()).toEqual([]);
    });

    it('previews Everyone, the groups and the chosen spaces, naming only what the inviter sees', async () => {
      const kids = await seedGroup('Kids');
      const other = await seedGroup('Other');
      const home = await seedSpace('Home', {
        role: 'reader',
        groupId: everyone,
      });
      const chores = await seedSpace('Chores', { role: 'writer', groupId: kids });
      const recipes = await seedSpace('Recipes', { role: 'admin' });
      await seedSpace('Surprise party', { groupId: kids });
      await seedSpace('Old', {
        role: 'admin',
        groupId: kids,
        values: { archivedAt: new Date() },
      });
      await seedSpace('Unrelated', { role: 'admin', groupId: other });

      expect(
        await inviteSpaces.preview(inviter, workspace.id, [kids], [recipes]),
      ).toEqual({
        spaces: [
          { id: chores, name: 'Chores' },
          { id: home, name: 'Home' },
          { id: recipes, name: 'Recipes' },
        ],
        otherCount: 1,
      });
      expect(
        await inviteSpaces.preview(inviter, workspace.id, undefined, undefined),
      ).toEqual({ spaces: [{ id: home, name: 'Home' }], otherCount: 0 });
    });

    it('tells the join page who invited them, without an address', async () => {
      await invite();
      const info = await service.getInvitationById(
        (await invitation()).id,
        workspace,
      );
      expect(info).toMatchObject({
        email: 'ada@invite.test',
        invitedByName: 'Grace',
        workspaceName: 'Family',
      });
      expect(JSON.stringify(info)).not.toContain('grace@');
    });
  },
);
