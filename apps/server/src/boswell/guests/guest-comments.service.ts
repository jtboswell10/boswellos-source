// BoswellOS page sharing (AGPL-3.0).
// Guest comments, written through the repo (the staff comment service wants a
// real user). No notification goes to anyone; members watching the page see
// the comment live through the usual comment event.
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { validate as isUuid } from 'uuid';
import { CommentRepo } from '@docmost/db/repos/comment/comment.repo';
import { WsService } from '../../ws/ws.service';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { GuestRepo } from './guest.repo';
import { GuestContext } from './guest.types';
import { guestDisplayName } from './guest-access.service';
import { sanitizeGuestDoc } from './guest-content';
import { sanitizeGuestCommentInput } from './guest-comment-content';

export const GUEST_COMMENTS_PER_HOUR = 30;

/** The shape a guest sees: a name and the words, never an email or an id of a person. */
export function toGuestComment(row: any, ctx: GuestContext, appOrigin: string) {
  return {
    id: row.id,
    parentCommentId: row.parentCommentId ?? null,
    content: sanitizeGuestDoc(row.content, {
      role: 'view',
      grantId: ctx.grantId,
      pageFiles: new Map(),
      appOrigin,
    }),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    resolved: !!row.resolvedAt,
    author: { name: row.guestName ? `${row.guestName} (guest)` : (row.userName ?? 'Member') },
  };
}

@Injectable()
export class GuestCommentsService {
  constructor(
    private readonly repo: GuestRepo,
    private readonly commentRepo: CommentRepo,
    private readonly ws: WsService,
    private readonly env: EnvironmentService,
  ) {}

  async list(ctx: GuestContext) {
    if (ctx.role !== 'comment' && ctx.role !== 'edit') {
      throw new ForbiddenException('You can read this page but not its comments.');
    }
    const rows = await this.repo.listComments(ctx.pageId);
    const origin = this.env.getAppUrl();
    return { comments: rows.map((r) => toGuestComment(r, ctx, origin)) };
  }

  async create(ctx: GuestContext, dto: { content: unknown; parentCommentId?: string | null }) {
    if (ctx.role !== 'comment' && ctx.role !== 'edit') {
      throw new ForbiddenException('You can read this page but not comment on it.');
    }
    const origin = this.env.getAppUrl();
    const content = sanitizeGuestCommentInput(dto.content, origin);

    let parentId: string | null = null;
    if (dto.parentCommentId) {
      if (!isUuid(dto.parentCommentId)) throw new BadRequestException('Parent comment not found');
      const parent = await this.repo.findComment(dto.parentCommentId);
      if (!parent || parent.pageId !== ctx.pageId) throw new BadRequestException('Parent comment not found');
      if (parent.parentCommentId) throw new BadRequestException('You cannot reply to a reply');
      parentId = parent.id;
    }

    if ((await this.repo.recentGuestComments(ctx.grantId, 60)) >= GUEST_COMMENTS_PER_HOUR) {
      throw new HttpException('That is a lot of comments. Please wait a little.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const guestName = guestDisplayName(ctx.name, ctx.email);
    const inserted = await this.repo.insertGuestComment({
      workspaceId: ctx.workspaceId,
      spaceId: ctx.spaceId,
      pageId: ctx.pageId,
      grantId: ctx.grantId,
      guestName,
      content,
      parentCommentId: parentId,
    });

    // Members see it live, under the same access rules as any other comment.
    const full = await this.commentRepo.findById(inserted.id, {
      includeCreator: true,
      includeResolvedBy: true,
    });
    void this.ws
      .emitCommentEvent(ctx.spaceId, ctx.pageId, {
        operation: 'commentCreated',
        pageId: ctx.pageId,
        comment: { ...full, guestName },
      })
      .catch(() => undefined);

    return {
      comment: toGuestComment(
        { ...inserted, guestName, userName: null },
        ctx,
        origin,
      ),
    };
  }
}
