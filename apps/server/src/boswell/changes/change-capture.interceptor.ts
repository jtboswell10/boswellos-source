// BoswellOS connectors (AGPL-3.0). Notes page and comment changes made through
// the HTTP API (move, trash, restore, title edit, new comment), with who did
// it. It runs after the handler succeeded and only queues a note: it never
// changes the response, waits for nothing and swallows every error.
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { RequestActor, runAsRequestActor } from './request-actor';
import { normalizeRoutePath } from '../bot-guard/bot-rules';
import { ChangeLogService } from './change-log.service';
import type { ChangeKind } from './changes.types';

interface Match {
  kind: ChangeKind;
  /** Body field that names the page. */
  pageField: string;
  coalesce?: boolean;
  detail?: (body: any, result: any) => Record<string, unknown> | null;
}

const idOf = (v: unknown) => (typeof v === 'string' && v.length <= 100 ? v : undefined);

export const CAPTURE_ROUTES: Record<string, (body: any) => Match | null> = {
  '/pages/move': (b) => ({
    kind: 'page.moved',
    pageField: 'pageId',
    detail: () => ({ parentPageId: idOf(b?.parentPageId) ?? null }),
  }),
  '/pages/move-to-space': (b) => ({
    kind: 'page.moved',
    pageField: 'pageId',
    detail: () => ({ toSpaceId: idOf(b?.spaceId) ?? null }),
  }),
  // A permanent delete leaves nothing to point at, so only the trash is noted.
  '/pages/delete': (b) =>
    b?.permanentlyDelete === true || b?.permanentlyDelete === 'true'
      ? null
      : { kind: 'page.trashed', pageField: 'pageId' },
  '/pages/restore': () => ({ kind: 'page.restored', pageField: 'pageId' }),
  '/pages/update': () => ({ kind: 'page.updated', pageField: 'pageId', coalesce: true }),
  '/comments/create': () => ({
    kind: 'comment.created',
    pageField: 'pageId',
    detail: (_b, result) => {
      const commentId = idOf(result?.data?.id ?? result?.id);
      return commentId ? { commentId } : null;
    },
  }),
};

@Injectable()
export class ChangeCaptureInterceptor implements NestInterceptor {
  constructor(private readonly changes: ChangeLogService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const matcher = this.matcherFor(req);
    const actor = this.actorOf(req);

    const source = (): Observable<any> =>
      matcher
        ? next.handle().pipe(
            tap((result) => {
              try {
                const user = req.user?.user;
                const workspaceId: string | undefined = req.user?.workspace?.id ?? user?.workspaceId;
                if (!user?.id || !workspaceId) return;
                const m = matcher(req.body);
                const ref = idOf(req.body?.[m?.pageField ?? 'pageId']);
                if (!m || !ref) return;
                this.changes.recordForPage(
                  m.kind,
                  ref,
                  workspaceId,
                  user.id,
                  m.detail ? m.detail(req.body, result) : null,
                  { coalesce: m.coalesce, actorIsBot: actor?.isBot },
                );
              } catch {
                // a note that cannot be made is not worth a failed request
              }
            }),
          )
        : next.handle();

    if (!actor) return source();
    // Run the handler inside the request's actor, so the page-created event it
    // may emit can tell a bot's write from a person's.
    return new Observable((sub) => {
      const inner = runAsRequestActor(actor, () => source().subscribe(sub));
      return () => inner.unsubscribe();
    });
  }

  /** The caller, and whether they came in with a bot key (known for certain here). */
  private actorOf(req: any): RequestActor | null {
    try {
      const id = req?.user?.user?.id;
      if (!id) return null;
      return { userId: id, isBot: req.user.authType === JwtType.API_KEY };
    } catch {
      return null;
    }
  }

  private matcherFor(req: any) {
    try {
      if (!req?.user || req.method !== 'POST') return null;
      const url: string = req.routeOptions?.url ?? req.url ?? '';
      return CAPTURE_ROUTES[normalizeRoutePath(url)] ?? null;
    } catch {
      return null;
    }
  }
}
