// BoswellOS connectors (AGPL-3.0). HTTP endpoints under /api/boswell/connectors.
// Same gate as the chat tools: for anyone else they answer { enabled: false }
// and nothing more. Interactive sessions only, never API keys.
import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { User } from '@docmost/db/types/entity.types';
import { AiConnectorsService } from './ai-connectors.service';

export class DraftStatusDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  messageId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  actionId: string;
}

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('boswell/connectors')
export class AiConnectorsController {
  constructor(private readonly connectors: AiConnectorsService) {}

  /** One line for the chat panel: "Connected: mail 7, calendar 3, Drive 0". */
  @HttpCode(HttpStatus.OK)
  @Post('status')
  status(@AuthUser() user: User) {
    return this.connectors.status(user);
  }

  /** Where Ammon's draft job stands, for a card the person already approved. */
  @HttpCode(HttpStatus.OK)
  @Post('draft-status')
  draftStatus(@Body() dto: DraftStatusDto, @AuthUser() user: User) {
    return this.connectors.draftStatus(user, dto.messageId, dto.actionId);
  }
}
