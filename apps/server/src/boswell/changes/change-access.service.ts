// BoswellOS connectors (AGPL-3.0). Who may see a change: exactly the rules
// page viewing uses. The caller must be a member of the page's space (directly
// or through a group, archived spaces left out), and when any page above it is
// restricted, one of those permissions must include the caller. A database row
// change is judged by the database page it belongs to.
import { Injectable } from '@nestjs/common';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';

@Injectable()
export class ChangeAccess {
  constructor(
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
  ) {}

  allowedSpaceIds(userId: string): Promise<string[]> {
    return this.spaceMemberRepo.getUserSpaceIds(userId, { excludeArchived: true });
  }

  /** The page ids among `items` that `userId` may view. */
  async viewablePageIds(
    userId: string,
    items: { pageId: string; spaceId: string }[],
    allowedSpaces: Iterable<string>,
  ): Promise<Set<string>> {
    const allowed = new Set(allowedSpaces);
    const bySpace = new Map<string, Set<string>>();
    for (const it of items) {
      if (!allowed.has(it.spaceId)) continue;
      if (!bySpace.has(it.spaceId)) bySpace.set(it.spaceId, new Set());
      bySpace.get(it.spaceId)!.add(it.pageId);
    }
    const out = new Set<string>();
    for (const [spaceId, ids] of bySpace) {
      const ok = await this.pagePermissionRepo.filterAccessiblePageIds({
        pageIds: [...ids],
        userId,
        spaceId,
      });
      ok.forEach((id) => out.add(id));
    }
    return out;
  }
}
