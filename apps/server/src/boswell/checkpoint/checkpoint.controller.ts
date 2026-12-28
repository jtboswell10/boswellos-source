// BoswellOS: save a page version on demand so a bot write can always be
// undone. Returns the id of the version that holds the page as it is now.
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { PageHistoryRepo } from '@docmost/db/repos/page/page-history.repo';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { PageService } from '../../core/page/services/page.service';
import { isSameDocumentContent } from '../../collaboration/content-comparison.util';
import { isSameTitle } from '../../core/page/verification/page-verification-invalidation.utils';

export class CheckpointDto {
  @IsUUID()
  pageId: string;
}

@UseGuards(JwtAuthGuard)
@Controller('boswell')
export class CheckpointController {
  constructor(
    private readonly pageRepo: PageRepo,
    private readonly pageHistoryRepo: PageHistoryRepo,
    private readonly pageAccessService: PageAccessService,
    private readonly pageService: PageService,
  ) {}

  // Write scope (no read metadata): only callers who can edit may add versions.
  @HttpCode(HttpStatus.OK)
  @Post('pages/checkpoint')
  async checkpoint(
    @Body() dto: CheckpointDto,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const page = await this.pageRepo.findById(dto.pageId, {
      includeContent: true,
    });
    if (!page || page.workspaceId !== workspace.id || page.deletedAt) {
      throw new NotFoundException('Page not found');
    }
    await this.pageAccessService.validateCanEdit(page, user);

    const live = await this.pageService.getLiveContent(page.id);
    if (live) page.content = live as any;

    const last = await this.pageHistoryRepo.findPageLastHistory(page.id, {
      includeContent: true,
    });
    if (
      last &&
      isSameDocumentContent(last.content as any, page.content as any) &&
      isSameTitle(last.title, page.title)
    ) {
      return { pageId: page.id, historyId: last.id, created: false };
    }

    const saved = await this.pageHistoryRepo.saveHistory(page, {
      contributorIds: page.lastUpdatedById ? [page.lastUpdatedById] : [],
    });
    return { pageId: page.id, historyId: saved.id, created: true };
  }
}
