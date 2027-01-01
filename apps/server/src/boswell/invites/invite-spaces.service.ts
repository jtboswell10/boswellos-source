// BoswellOS layout (AGPL-3.0).
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { User } from '@docmost/db/types/entity.types';
import { SpaceRole } from '../../common/helpers/types/permission';

export interface InvitePreview {
  spaces: { id: string; name: string | null }[];
  // spaces they would see that the inviter can't, so they stay unnamed
  otherCount: number;
}

@Injectable()
export class InviteSpacesService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceMemberRepo: SpaceMemberRepo,
  ) {}

  // Returns the ids without repeats, or refuses the lot.
  async assertCanGrant(
    authUser: Pick<User, 'id'>,
    workspaceId: string,
    spaceIds: string[] | undefined,
  ): Promise<string[]> {
    const ids = [...new Set((spaceIds ?? []).map((id) => id.toLowerCase()))];
    if (ids.length === 0) return [];

    const spaces = await this.db
      .selectFrom('spaces')
      .select(['id', 'isPersonal', 'archivedAt'])
      .where('id', 'in', ids)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();

    const roles = await this.spaceMemberRepo.getUserRolesForSpaces(
      authUser.id,
      ids,
    );
    const managed = new Set(
      roles
        .filter((row) => row.role === SpaceRole.ADMIN)
        .map((row) => row.spaceId),
    );

    // Checked first and worded the same for a space that doesn't exist, so
    // the answer says nothing about spaces the inviter doesn't manage.
    if (
      spaces.length !== ids.length ||
      spaces.some((space) => !managed.has(space.id))
    ) {
      throw new ForbiddenException(
        'You can only share spaces whose members you manage.',
      );
    }
    if (spaces.some((space) => space.isPersonal)) {
      throw new BadRequestException("Private spaces can't be shared.");
    }
    if (spaces.some((space) => space.archivedAt)) {
      throw new BadRequestException("Archived spaces can't be shared.");
    }

    return ids;
  }

  // Renewed invitations keep nothing from last time.
  async replaceForInvitations(
    trx: KyselyTransaction,
    invitationIds: string[],
    spaceIds: string[],
    role: string,
  ): Promise<void> {
    if (invitationIds.length === 0) return;

    await trx
      .deleteFrom('boswellInvitationSpaces')
      .where('invitationId', 'in', invitationIds)
      .execute();

    if (spaceIds.length === 0) return;

    await trx
      .insertInto('boswellInvitationSpaces')
      .values(
        invitationIds.flatMap((invitationId) =>
          spaceIds.map((spaceId) => ({ invitationId, spaceId, role })),
        ),
      )
      .execute();
  }

  // Call before the invitation row is deleted: its spaces go with it.
  async joinSpaces(
    trx: KyselyTransaction,
    invitation: { id: string; invitedById: string | null },
    userId: string,
    workspaceId: string,
  ): Promise<string[]> {
    const chosen = await trx
      .selectFrom('boswellInvitationSpaces as chosen')
      .innerJoin('spaces', 'spaces.id', 'chosen.spaceId')
      .select(['chosen.spaceId', 'chosen.role'])
      .where('chosen.invitationId', '=', invitation.id)
      .where('spaces.workspaceId', '=', workspaceId)
      .where('spaces.deletedAt', 'is', null)
      .where('spaces.archivedAt', 'is', null)
      .where('spaces.isPersonal', '=', false)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('spaceMembers')
              .select('spaceMembers.id')
              .whereRef('spaceMembers.spaceId', '=', 'chosen.spaceId')
              .where('spaceMembers.userId', '=', userId),
          ),
        ),
      )
      .execute();

    if (chosen.length === 0) return [];

    await trx
      .insertInto('spaceMembers')
      .values(
        chosen.map((row) => ({
          userId,
          spaceId: row.spaceId,
          role: row.role,
          addedById: invitation.invitedById,
        })),
      )
      .execute();

    return chosen.map((row) => row.spaceId);
  }

  // Every space the person would see: through Everyone, the groups and the
  // chosen spaces.
  async preview(
    authUser: Pick<User, 'id'>,
    workspaceId: string,
    groupIds: string[] | undefined,
    spaceIds: string[] | undefined,
  ): Promise<InvitePreview> {
    const chosenIds = await this.assertCanGrant(
      authUser,
      workspaceId,
      spaceIds,
    );

    const groups = await this.db
      .selectFrom('groups')
      .select('id')
      .where('workspaceId', '=', workspaceId)
      .where((eb) =>
        eb.or([
          eb('isDefault', '=', true),
          ...(groupIds?.length ? [eb('id', 'in', groupIds)] : []),
        ]),
      )
      .execute();

    const throughGroups = await this.spaceMemberRepo.getSpaceIdsByGroupIds(
      groups.map((group) => group.id),
    );
    const ids = [...new Set([...chosenIds, ...throughGroups])];
    if (ids.length === 0) return { spaces: [], otherCount: 0 };

    const all = await this.db
      .selectFrom('spaces')
      .select(['id', 'name'])
      .where('id', 'in', ids)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('archivedAt', 'is', null)
      .orderBy('name', 'asc')
      .execute();

    const visible = new Set(
      await this.spaceMemberRepo.getUserSpaceIds(authUser.id),
    );
    const spaces = all.filter((space) => visible.has(space.id));
    return { spaces, otherCount: all.length - spaces.length };
  }
}
