// BoswellOS layout (AGPL-3.0).
import { ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { User, Workspace } from '@docmost/db/types/entity.types';
import WorkspaceAbilityFactory from '../../core/casl/abilities/workspace-ability.factory';
import {
  WorkspaceCaslAction,
  WorkspaceCaslSubject,
} from '../../core/casl/interfaces/workspace-ability.type';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { UpdateLayoutDto } from './layout.dto';
import { LayoutRepo, StoredLayout } from './layout.repo';

// The same shapes as apps/client/src/boswell/layout/layout-api.ts.
export interface StartPage {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceSlug: string;
  spaceName: string;
}

export interface LayoutPrefs {
  pinned: string[] | null;
  hidden: string[];
  suggested: string[];
  welcomeDismissed: boolean;
  startPage: StartPage | null;
}

@Injectable()
export class LayoutService {
  constructor(
    private readonly repo: LayoutRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pageRepo: PageRepo,
    private readonly pageAccess: PageAccessService,
    private readonly workspaceAbility: WorkspaceAbilityFactory,
  ) {}

  async get(user: User, workspace: Workspace): Promise<LayoutPrefs> {
    const [stored, startPageId, suggested, spaceIds] = await Promise.all([
      this.repo.findUserLayout(user.id, workspace.id),
      this.repo.findStartPageId(workspace.id),
      this.repo.findSuggestedSpaceIds(user.id, workspace.id),
      this.spaceMemberRepo.getUserSpaceIds(user.id),
    ]);
    const mine = new Set(spaceIds);
    const visible = (ids: string[]) => [...new Set(ids)].filter((id) => mine.has(id));

    return {
      pinned: Array.isArray(stored.pinned) ? visible(stored.pinned) : null,
      hidden: Array.isArray(stored.hidden) ? visible(stored.hidden) : [],
      suggested,
      welcomeDismissed: stored.welcomeDismissed === true,
      startPage: startPageId
        ? await this.readableStartPage(startPageId, user, workspace, mine)
        : null,
    };
  }

  async update(user: User, workspace: Workspace, dto: UpdateLayoutDto): Promise<LayoutPrefs> {
    const patch: StoredLayout = {};
    if (dto.pinned !== undefined) patch.pinned = [...new Set(dto.pinned)];
    if (dto.hidden !== undefined) patch.hidden = [...new Set(dto.hidden)];
    if (dto.welcomeDismissed !== undefined) patch.welcomeDismissed = dto.welcomeDismissed;
    if (Object.keys(patch).length > 0) {
      await this.repo.mergeUserLayout(user.id, workspace.id, patch);
    }
    return this.get(user, workspace);
  }

  async setStartPage(user: User, workspace: Workspace, pageId: string | null): Promise<LayoutPrefs> {
    const ability = this.workspaceAbility.createForUser(user, workspace);
    if (ability.cannot(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.Settings)) {
      throw new ForbiddenException();
    }
    if (pageId !== null) {
      const mine = new Set(await this.spaceMemberRepo.getUserSpaceIds(user.id));
      // One answer for missing and unreadable, so it doesn't tell which pages exist.
      if (!(await this.readableStartPage(pageId, user, workspace, mine))) {
        throw new NotFoundException('Page not found');
      }
    }
    await this.repo.setStartPageId(workspace.id, pageId);
    return this.get(user, workspace);
  }

  private async readableStartPage(
    pageId: string,
    user: User,
    workspace: Workspace,
    mySpaceIds: Set<string>,
  ): Promise<StartPage | null> {
    const page = await this.pageRepo.findById(pageId, { includeSpace: true });
    if (!page || page.deletedAt || page.workspaceId !== workspace.id) return null;
    // Leaves out pages whose space is in the trash.
    if (!mySpaceIds.has(page.spaceId)) return null;
    try {
      await this.pageAccess.validateCanView(page, user, { skipCache: true });
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return null;
      throw err;
    }
    const { space } = page as any;
    return {
      id: page.id,
      slugId: page.slugId,
      title: page.title ?? null,
      icon: page.icon ?? null,
      spaceSlug: space.slug,
      spaceName: space.name,
    };
  }
}
