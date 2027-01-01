// BoswellOS private spaces (AGPL-3.0).
// Everyone who signs in gets one space that only they can open. It is an
// ordinary space marked is_personal, so the usual space rules apply: nobody
// else sees it, workspace admins included, until its owner adds them.
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { Space, User, Workspace } from '@docmost/db/types/entity.types';
import { SpaceService } from '../../core/space/services/space.service';

export type PrivateSpace = { id: string; name: string; slug: string };

@Injectable()
export class PrivateSpacesService {
  constructor(
    private readonly spaceRepo: SpaceRepo,
    private readonly spaceService: SpaceService,
  ) {}

  /** The person's private space, made if they never had one. `space` is null
   * when they put theirs in the trash: that is their choice, so no new one. */
  async ensure(
    user: User,
    workspace: Workspace,
  ): Promise<{ space: PrivateSpace | null; created: boolean }> {
    const existing = await this.spaceRepo.findPersonalSpace(user.id, workspace.id);
    if (existing) return { space: view(existing), created: false };
    if (await this.spaceRepo.findTrashedPersonalSpace(user.id, workspace.id)) {
      return { space: null, created: false };
    }

    try {
      const space = await this.spaceService.createSpace(
        user,
        workspace.id,
        {
          name: 'My private space',
          description: 'Only you can see this space, unless you add someone.',
          slug: `private${randomBytes(5).toString('hex')}`,
        },
        undefined,
        { isPersonal: true },
      );
      return { space: view(space), created: true };
    } catch (err) {
      // Two tabs asked at once: the database allows one per person.
      if ((err as any)?.constraint_name !== 'spaces_personal_creator_unique') throw err;
      const winner = await this.spaceRepo.findPersonalSpace(user.id, workspace.id);
      return { space: winner ? view(winner) : null, created: false };
    }
  }
}

function view(space: Space): PrivateSpace {
  return { id: space.id, name: space.name, slug: space.slug };
}
