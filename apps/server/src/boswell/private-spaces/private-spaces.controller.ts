// BoswellOS private spaces (AGPL-3.0).
// Signed-in people only: an API key never gets a private space.
import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { PrivateSpacesService } from './private-spaces.service';

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('private-space')
export class PrivateSpacesController {
  constructor(private readonly privateSpaces: PrivateSpacesService) {}

  @HttpCode(HttpStatus.OK)
  @Post()
  mine(@AuthUser() user: User, @AuthWorkspace() workspace: Workspace) {
    return this.privateSpaces.ensure(user, workspace);
  }
}
