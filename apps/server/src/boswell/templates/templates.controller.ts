// BoswellOS page templates (AGPL-3.0).
// HTTP routes under /api/page-templates. Every route is a POST. Signed-in
// sessions only: an API key or OAuth token is refused by @RequireSessionAuth,
// and guests never carry a member session.
import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { UserThrottlerGuard } from '../../integrations/throttle/user-throttler.guard';
import {
  ALL_NAMED_THROTTLERS_SKIPPED,
  TEMPLATE_USE_THROTTLER,
} from '../../integrations/throttle/throttler-names';
import { TemplatesService } from './templates.service';
import {
  ApplyTemplateDto,
  ListTemplatesDto,
  ReplaceTemplateDto,
  SavePageTemplateDto,
  TemplateIdDto,
  UpdateTemplateDto,
  UseTemplateDto,
} from './templates.dto';

const USE_THROTTLE = { ...ALL_NAMED_THROTTLERS_SKIPPED, [TEMPLATE_USE_THROTTLER]: false };
const USE_LIMIT = { [TEMPLATE_USE_THROTTLER]: { limit: 20, ttl: 60_000 } };

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('page-templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @HttpCode(HttpStatus.OK)
  @Post('list')
  list(@Body() dto: ListTemplatesDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.list(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('get')
  get(@Body() dto: TemplateIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.get(user, ws, dto.templateId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('save-page')
  savePage(@Body() dto: SavePageTemplateDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.savePage(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('update')
  update(@Body() dto: UpdateTemplateDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.update(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('replace')
  replace(@Body() dto: ReplaceTemplateDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.replace(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('delete')
  remove(@Body() dto: TemplateIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.remove(user, ws, dto.templateId);
  }

  @UseGuards(UserThrottlerGuard)
  @SkipThrottle(USE_THROTTLE)
  @Throttle(USE_LIMIT)
  @HttpCode(HttpStatus.OK)
  @Post('use')
  use(@Body() dto: UseTemplateDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.use(user, ws, dto);
  }

  @UseGuards(UserThrottlerGuard)
  @SkipThrottle(USE_THROTTLE)
  @Throttle(USE_LIMIT)
  @HttpCode(HttpStatus.OK)
  @Post('apply')
  apply(@Body() dto: ApplyTemplateDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.templates.apply(user, ws, dto);
  }
}
