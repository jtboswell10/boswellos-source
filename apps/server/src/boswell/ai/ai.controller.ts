// BoswellOS AI panel (AGPL-3.0). HTTP endpoints under /api/boswell-ai.
// Only interactive sessions may use them, so API keys and OAuth clients can
// never spend the family's AI budget.
import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequireSessionAuth } from '../../common/decorators/require-session-auth.decorator';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { User } from '@docmost/db/types/entity.types';
import { UserRole } from '../../common/helpers/types/permission';
import { AiChatService } from './ai-chat.service';
import { AiBudgetService } from './ai-budget.service';
import { AiWriteService } from './ai-write.service';
import { openSse } from './ai-sse';
import { AI_MODELS, DEFAULT_MODEL } from './ai-pricing.config';
import {
  ChatIdDto,
  ResolveActionDto,
  SendMessageDto,
  UpdateAiSettingsDto,
  UserCapDto,
  WriteDto,
} from './ai.dto';

@UseGuards(JwtAuthGuard)
@RequireSessionAuth()
@Controller('boswell-ai')
export class AiController {
  private readonly logger = new Logger('BoswellAi');

  constructor(
    private readonly chat: AiChatService,
    private readonly budget: AiBudgetService,
    private readonly writer: AiWriteService,
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post('config')
  async config(@AuthUser() user: User) {
    return {
      configured: this.chat.configured,
      defaultModel: DEFAULT_MODEL,
      models: Object.entries(AI_MODELS).map(([key, m]) => ({
        key,
        id: m.id,
        label: m.label,
      })),
      usage: await this.budget.myUsage(user.workspaceId, user.id),
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('chats')
  listChats(@AuthUser() user: User) {
    return this.chat.listChats(user);
  }

  @HttpCode(HttpStatus.OK)
  @Post('chats/messages')
  messages(@Body() dto: ChatIdDto, @AuthUser() user: User) {
    return this.chat.getMessages(dto.chatId, user);
  }

  @HttpCode(HttpStatus.OK)
  @Post('chats/delete')
  async deleteChat(@Body() dto: ChatIdDto, @AuthUser() user: User) {
    await this.chat.deleteChat(dto.chatId, user);
    return { ok: true };
  }

  @HttpCode(HttpStatus.OK)
  @Post('actions/resolve')
  resolveAction(@Body() dto: ResolveActionDto, @AuthUser() user: User) {
    return this.chat.resolveAction(user, dto.messageId, dto.actionId, dto.decision);
  }

  /** Streams one turn as Server-Sent Events. */
  @Post('chat/stream')
  async stream(
    @Body() dto: SendMessageDto,
    @AuthUser() user: User,
    @Res() res: FastifyReply,
  ) {
    const sse = openSse(res);
    try {
      await this.chat.runTurn(user, dto, sse.emit, sse.signal);
    } catch (err) {
      const status = (err as any)?.status;
      this.logger.warn(`turn failed: ${(err as Error)?.message}`);
      sse.emit('error', {
        code: status === 404 ? 'not_found' : 'server_error',
        message: status === 404 ? 'That chat no longer exists.' : 'Something went wrong. Please try again.',
      });
    } finally {
      sse.end();
    }
  }

  /** Inline writing help from the editor: one streamed rewrite, Markdown only. */
  @Post('write/stream')
  async write(
    @Body() dto: WriteDto,
    @AuthUser() user: User,
    @Res() res: FastifyReply,
  ) {
    const sse = openSse(res);
    try {
      await this.writer.run(user, dto, sse.emit, sse.signal);
    } catch (err) {
      this.logger.warn(`write failed: ${(err as Error)?.message}`);
      sse.emit('error', { code: 'server_error', message: 'Something went wrong. Please try again.' });
    } finally {
      sse.end();
    }
  }

  // ---- admin ---------------------------------------------------------------

  private assertAdmin(user: User) {
    if (user.role !== UserRole.OWNER && user.role !== UserRole.ADMIN) {
      throw new ForbiddenException();
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post('admin/usage')
  async usage(@AuthUser() user: User) {
    this.assertAdmin(user);
    return this.budget.report(user.workspaceId);
  }

  @HttpCode(HttpStatus.OK)
  @Post('admin/settings')
  async updateSettings(@Body() dto: UpdateAiSettingsDto, @AuthUser() user: User) {
    this.assertAdmin(user);
    return this.budget.updateSettings(user.workspaceId, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('admin/user-cap')
  async userCap(@Body() dto: UserCapDto, @AuthUser() user: User) {
    this.assertAdmin(user);
    await this.budget.setUserCap(user.workspaceId, dto.userId, dto.monthlyCapUsd ?? null);
    return { ok: true };
  }
}
