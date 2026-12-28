// BoswellOS page sharing (AGPL-3.0).
// Everything a guest can do lives under /api/guest/:grantId. The first three
// routes sign a guest in; every other route sits behind GuestGuard. The
// ordinary JWT guard is never involved, and a guest token is not accepted by it.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';
import { validate as isUuid } from 'uuid';
import { Public } from '../../common/decorators/public.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { Workspace } from '@docmost/db/types/entity.types';
import {
  ALL_NAMED_THROTTLERS_SKIPPED,
  GUEST_AUTH_THROTTLER,
} from '../../integrations/throttle/throttler-names';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { AttachmentRepo } from '@docmost/db/repos/attachment/attachment.repo';
import { StorageService } from '../../integrations/storage/storage.service';
import { TokenService } from '../../core/auth/services/token.service';
import { inlineFileExtensions } from '../../core/attachment/attachment.constants';
import { GUEST_COOKIE, GUEST_SESSION_DAYS } from './guest.constants';
import { GuestAuthService } from './guest-auth.service';
import { GuestCommentsService } from './guest-comments.service';
import { guestDisplayName } from './guest-access.service';
import { GuestGuard, guestOf } from './guest.guard';
import { GuestHeadersInterceptor } from './guest.interceptor';
import { GuestRepo } from './guest.repo';
import { guestCover, sanitizeGuestDoc } from './guest-content';
import { guestMayReadAttachment } from './guest-files';
import { GuestCommentCreateDto, GuestKeyDto, GuestVerifyDto } from './guest.dto';

const AUTH_THROTTLE = { ...ALL_NAMED_THROTTLERS_SKIPPED, [GUEST_AUTH_THROTTLER]: false };

@Public()
@UseInterceptors(GuestHeadersInterceptor)
@Controller('guest/:grantId')
export class GuestController {
  constructor(
    private readonly auth: GuestAuthService,
    private readonly comments: GuestCommentsService,
    private readonly repo: GuestRepo,
    private readonly pageRepo: PageRepo,
    private readonly attachmentRepo: AttachmentRepo,
    private readonly storage: StorageService,
    private readonly tokens: TokenService,
    private readonly env: EnvironmentService,
  ) {}

  private cookiePath(grantId: string) {
    return `/api/guest/${grantId}`;
  }

  // ---- sign-in (no session yet) -------------------------------------------

  @UseGuards(ThrottlerGuard)
  @SkipThrottle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('start')
  start(
    @Param('grantId') grantId: string,
    @Body() dto: GuestKeyDto,
    @Req() req: FastifyRequest,
    @AuthWorkspace() ws: Workspace,
  ) {
    return this.auth.start(grantId, dto.key, ws.id, (req as any).cookies?.[GUEST_COOKIE]);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('code')
  code(@Param('grantId') grantId: string, @Body() dto: GuestKeyDto, @AuthWorkspace() ws: Workspace) {
    return this.auth.sendCode(grantId, dto.key, ws.id);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Post('verify')
  async verify(
    @Param('grantId') grantId: string,
    @Body() dto: GuestVerifyDto,
    @Res({ passthrough: true }) res: FastifyReply,
    @AuthWorkspace() ws: Workspace,
  ) {
    const { token, expiresAt } = await this.auth.verify(grantId, dto.key, dto.code, ws.id);
    res.setCookie(GUEST_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.isHttps(),
      path: this.cookiePath(grantId),
      expires: expiresAt,
      maxAge: GUEST_SESSION_DAYS * 86_400,
    });
    return { ok: true };
  }

  // ---- signed-in guest ----------------------------------------------------

  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @Post('page')
  async page(@Req() req: FastifyRequest) {
    const guest = guestOf(req);
    const page = await this.pageRepo.findById(guest.pageId, { includeContent: true });
    if (!page || page.deletedAt || page.workspaceId !== guest.workspaceId) throw new NotFoundException();

    const pageFiles = await this.repo.pageAttachments(page.id, page.workspaceId);
    const content = sanitizeGuestDoc(page.content, {
      role: guest.role,
      grantId: guest.grantId,
      pageFiles,
      appOrigin: this.env.getAppUrl(),
    });
    return {
      page: {
        id: page.id,
        title: page.title,
        icon: page.icon,
        coverPhoto: guestCover(page.coverPhoto, guest.grantId, pageFiles),
        content,
        updatedAt: page.updatedAt,
      },
      role: guest.role,
      guest: { name: guestDisplayName(guest.name, guest.email), email: guest.email },
    };
  }

  @UseGuards(GuestGuard)
  @Get('files/:fileId/:fileName')
  async file(
    @Param('fileId') fileId: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const guest = guestOf(req);
    if (!isUuid(fileId)) throw new NotFoundException();
    const attachment = await this.attachmentRepo.findById(fileId);
    if (!guestMayReadAttachment(attachment, guest)) throw new NotFoundException();

    try {
      return await this.sendFile(req, res, attachment as any);
    } catch {
      throw new NotFoundException();
    }
  }

  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @Post('comments')
  listComments(@Req() req: FastifyRequest) {
    return this.comments.list(guestOf(req));
  }

  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @Post('comments/create')
  createComment(@Req() req: FastifyRequest, @Body() dto: GuestCommentCreateDto) {
    return this.comments.create(guestOf(req), dto);
  }

  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @Post('collab-token')
  async collabToken(@Req() req: FastifyRequest) {
    const guest = guestOf(req);
    if (guest.role !== 'edit') throw new NotFoundException();
    const token = await this.tokens.generateGuestCollabToken({
      sessionId: guest.sessionId,
      grantId: guest.grantId,
      pageId: guest.pageId,
      workspaceId: guest.workspaceId,
    });
    return { token };
  }

  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @Post('sign-out')
  async signOut(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const guest = guestOf(req);
    await this.auth.signOut(guest.sessionId);
    res.clearCookie(GUEST_COOKIE, { path: this.cookiePath(guest.grantId) });
    return { ok: true };
  }

  // Same headers as the member file route, but never cached anywhere.
  private async sendFile(req: FastifyRequest, res: FastifyReply, attachment: any) {
    const fileSize = Number(attachment.fileSize);
    const rangeHeader = req.headers.range;

    res.header('Cache-Control', 'private, no-store');
    res.header('X-Content-Type-Options', 'nosniff');
    res.header('Accept-Ranges', 'bytes');
    res.header('Content-Security-Policy', "base-uri 'none'; object-src 'self'; default-src 'self';");

    if (!inlineFileExtensions.includes(attachment.fileExt)) {
      res.header('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.fileName)}"`);
    }

    if (rangeHeader && fileSize) {
      const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
        if (start >= fileSize || start > end) {
          res.status(416);
          res.header('Content-Range', `bytes */${fileSize}`);
          return res.send();
        }
        const stream = await this.storage.readRangeStream(attachment.filePath, { start, end });
        res.status(206);
        res.headers({
          'Content-Type': attachment.mimeType,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': end - start + 1,
        });
        return res.send(stream);
      }
    }

    const stream = await this.storage.readStream(attachment.filePath);
    res.header('Content-Type', attachment.mimeType);
    if (fileSize && attachment.fileExt !== '.svg') res.header('Content-Length', fileSize);
    return res.send(stream);
  }
}
