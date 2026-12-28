// BoswellOS connectors (AGPL-3.0). HTTP routes under /api/boswell:
//   POST /changes           the change feed, after a sequence number
//   POST /watches/list|set|remove|ack
// Everything is a POST like the rest of the API. Changes are filtered to what
// the caller may view. Watches are for the connector owner and the bot key.
import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OAuthScope } from '../../common/decorators/oauth-scope.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { User } from '@docmost/db/types/entity.types';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { ChangesReadyGuard } from './changes-ready.guard';
import { ChangesQueryService } from './changes-query.service';
import { WatchCaller, WatchesService } from './watches.service';
import { ChangesListDto, WatchAckDto, WatchIdDto, WatchSetDto } from './changes.dto';
import { ChangeValidationError } from './changes.types';

@UseGuards(JwtAuthGuard, ChangesReadyGuard)
@Controller('boswell')
export class ChangesController {
  constructor(
    private readonly queries: ChangesQueryService,
    private readonly watches: WatchesService,
  ) {}

  // Not named `caller`: Nest scans controllers through Object.create(Class), where
  // `caller` is a reserved function property and throws at startup.
  private callerOf(req: any, user: User): WatchCaller {
    return {
      id: user.id,
      workspaceId: user.workspaceId,
      role: user.role,
      email: user.email,
      isBotKey: req?.user?.authType === JwtType.API_KEY,
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('changes')
  @OAuthScope('read')
  async changes(@Body() dto: ChangesListDto, @AuthUser() user: User) {
    try {
      return await this.queries.list(user, dto);
    } catch (err) {
      if (err instanceof ChangeValidationError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post('watches/list')
  @OAuthScope('read')
  async list(@Req() req: any, @AuthUser() user: User) {
    return { items: await this.watches.list(this.callerOf(req, user)) };
  }

  @HttpCode(HttpStatus.OK)
  @Post('watches/set')
  @OAuthScope('write')
  set(@Body() dto: WatchSetDto, @Req() req: any, @AuthUser() user: User) {
    return this.watches.set(this.callerOf(req, user), dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('watches/remove')
  @OAuthScope('write')
  remove(@Body() dto: WatchIdDto, @Req() req: any, @AuthUser() user: User) {
    return this.watches.remove(this.callerOf(req, user), dto.id);
  }

  @HttpCode(HttpStatus.OK)
  @Post('watches/ack')
  @OAuthScope('write')
  ack(@Body() dto: WatchAckDto, @Req() req: any, @AuthUser() user: User) {
    return this.watches.ack(this.callerOf(req, user), dto.id, dto.seq);
  }
}
