// BoswellOS page sharing (AGPL-3.0).
// Staff routes under /api/page-guests. Signed-in sessions only: an API key or
// OAuth token is refused by @RequireSessionAuth. Every route is a POST.
import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { PageGuestsService } from './page-guests.service';
import {
  AddGuestDto,
  ContactsQueryDto,
  GrantIdDto,
  PageIdDto,
  UpdateGuestDto,
} from './guest.dto';

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('page-guests')
export class PageGuestsController {
  constructor(private readonly guests: PageGuestsService) {}

  @HttpCode(HttpStatus.OK)
  @Post('list')
  list(@Body() dto: PageIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.list(user, ws, dto.pageId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('add')
  add(@Body() dto: AddGuestDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.add(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('update')
  update(@Body() dto: UpdateGuestDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.update(user, ws, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('remove')
  remove(@Body() dto: GrantIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.remove(user, ws, dto.grantId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('link')
  link(@Body() dto: GrantIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.link(user, ws, dto.grantId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('new-link')
  newLink(@Body() dto: GrantIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.newLink(user, ws, dto.grantId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('resend')
  resend(@Body() dto: GrantIdDto, @AuthUser() user: User, @AuthWorkspace() ws: Workspace) {
    return this.guests.resend(user, ws, dto.grantId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('contacts')
  contacts(@Body() dto: ContactsQueryDto, @AuthUser() user: User) {
    return this.guests.contacts(user, dto.query);
  }
}
