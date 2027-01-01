// BoswellOS layout (AGPL-3.0).
// HTTP routes under /api/layout. Signed-in sessions only: @RequireSessionAuth
// refuses API keys and OAuth tokens, and guests never carry a member session.
import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { StartPageDto, UpdateLayoutDto } from './layout.dto';
import { LayoutService } from './layout.service';

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('layout')
export class LayoutController {
  constructor(private readonly layout: LayoutService) {}

  @HttpCode(HttpStatus.OK)
  @Post('get')
  get(@AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.layout.get(user, ws);
  }

  @HttpCode(HttpStatus.OK)
  @Post('update')
  update(@Body() dto: UpdateLayoutDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.layout.update(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('start-page')
  startPage(@Body() dto: StartPageDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.layout.setStartPage(user, ws, dto.pageId);
  }
}
