// BoswellOS layout (AGPL-3.0).
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CamelCasePlugin,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import {
  InviteUserDto,
  PreviewInviteDto,
} from '../../core/workspace/dto/invitation.dto';
import { InviteSpacesService } from './invite-spaces.service';

const ME = { id: 'me' };
const id = (n: number) =>
  `0192a0b4-0000-7000-8000-${String(n).padStart(12, '0')}`;

// The database's filters are tested in invite-spaces.integration.spec.ts.
function build(opts: {
  spaces?: Record<string, unknown>[];
  roles?: { spaceId: string; role: string }[];
  visible?: string[];
  throughGroups?: string[];
}) {
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => {
        const driver = new DummyDriver();
        driver.acquireConnection = async () =>
          ({
            executeQuery: async (q: { sql: string }) => ({
              rows: q.sql.includes('from "spaces"') ? (opts.spaces ?? []) : [],
            }),
            streamQuery: async function* () {},
          }) as any;
        return driver;
      },
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin()],
  });
  return new InviteSpacesService(
    db as any,
    {
      getUserRolesForSpaces: async () => opts.roles ?? [],
      getUserSpaceIds: async () => opts.visible ?? [],
      getSpaceIdsByGroupIds: async () => opts.throughGroups ?? [],
    } as any,
  );
}

const space = (n: number, extra = {}) => ({
  id: id(n),
  name: `Space ${n}`,
  is_personal: false,
  archived_at: null,
  ...extra,
});
const admin = (n: number) => ({ spaceId: id(n), role: 'admin' });

describe('InviteSpacesService', () => {
  it('lets someone share a space they manage, once each', async () => {
    const service = build({ spaces: [space(1)], roles: [admin(1)] });
    expect(await service.assertCanGrant(ME, 'ws', [id(1), id(1)])).toEqual([
      id(1),
    ]);
  });

  it.each([
    ['can only write in', [{ spaceId: id(2), role: 'writer' }], [1, 2]],
    ['are not in', [], [1, 2]],
    ['name but which does not exist', [], [1]],
  ])('refuses the lot over a space they %s', async (_name, roles, found) => {
    const service = build({
      spaces: found.map((n) => space(n)),
      roles: [admin(1), ...roles],
    });
    await expect(
      service.assertCanGrant(ME, 'ws', [id(1), id(2)]),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a private space, even to its owner', async () => {
    const service = build({
      spaces: [space(1, { is_personal: true })],
      roles: [admin(1)],
    });
    await expect(
      service.assertCanGrant(ME, 'ws', [id(1)]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("does not say that someone else's space is private", async () => {
    const service = build({ spaces: [space(1, { is_personal: true })] });
    await expect(
      service.assertCanGrant(ME, 'ws', [id(1)]),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses an archived space', async () => {
    const service = build({
      spaces: [space(1, { archived_at: new Date() })],
      roles: [admin(1)],
    });
    await expect(
      service.assertCanGrant(ME, 'ws', [id(1)]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('counts, but never names, spaces the inviter cannot see', async () => {
    const service = build({
      spaces: [space(1), space(2, { name: 'Surprise party' })],
      visible: [id(1)],
      throughGroups: [id(1), id(2)],
    });
    const preview = await service.preview(ME, 'ws', [id(9)], []);
    expect(preview).toEqual({
      spaces: [{ id: id(1), name: 'Space 1' }].map((s) =>
        expect.objectContaining(s),
      ),
      otherCount: 1,
    });
    expect(JSON.stringify(preview)).not.toContain('Surprise party');
    expect(JSON.stringify(preview)).not.toContain(id(2));
  });

  it('does not preview a space the inviter could not share', async () => {
    const service = build({ spaces: [space(1)], visible: [id(1)] });
    await expect(
      service.preview(ME, 'ws', [], [id(1)]),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('invitation requests', () => {
  const fields = async (cls: any, body: object) =>
    (await validate(plainToInstance(cls, body) as object)).map(
      (e) => e.property,
    );
  const invite = { emails: ['ada@example.com'], role: 'member' };

  it('takes spaces with a reader or writer role', async () => {
    expect(await fields(InviteUserDto, invite)).toEqual([]);
    expect(
      await fields(InviteUserDto, {
        ...invite,
        spaceIds: [id(1)],
        spaceRole: 'reader',
      }),
    ).toEqual([]);
  });

  it('refuses space admins, more than 25 spaces and things that are not ids', async () => {
    expect(
      await fields(InviteUserDto, { ...invite, spaceRole: 'admin' }),
    ).toEqual(['spaceRole']);
    const many = Array.from({ length: 26 }, (_, n) => id(n));
    expect(await fields(InviteUserDto, { ...invite, spaceIds: many })).toEqual([
      'spaceIds',
    ]);
    expect(await fields(PreviewInviteDto, { spaceIds: many })).toEqual([
      'spaceIds',
    ]);
    expect(await fields(PreviewInviteDto, { groupIds: ['x'] })).toEqual([
      'groupIds',
    ]);
  });
});
