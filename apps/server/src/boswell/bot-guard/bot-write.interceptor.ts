// BoswellOS: runs after auth guards on every route. For API-key callers it
// (1) refuses permanent deletes and (2) logs every successful write.
import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, tap, mergeMap } from 'rxjs';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { API_KEY_SCOPE_KEY } from '../../common/decorators/api-key-scope.decorator';
import { OAUTH_SCOPE_KEY } from '../../common/decorators/oauth-scope.decorator';
import {
  collectTargetIds,
  isHardDeleteRequest,
  normalizeRoutePath,
} from './bot-rules';
import { BotWriteLogService } from './bot-write-log.service';

@Injectable()
export class BotWriteInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly writeLog: BotWriteLogService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest();
    const auth = req?.user;
    if (!auth || auth.authType !== JwtType.API_KEY || !auth.user) {
      return next.handle();
    }

    const routeScope =
      this.reflector.get(API_KEY_SCOPE_KEY, context.getHandler()) ??
      this.reflector.getAllAndOverride(OAUTH_SCOPE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
    const isRead = routeScope === 'read';
    if (isRead) return next.handle();

    const url: string = req.routeOptions?.url ?? req.url ?? '';
    const route = normalizeRoutePath(url);
    const base = {
      workspaceId: auth.workspace?.id ?? auth.user.workspaceId,
      userId: auth.user.id,
      userName: auth.user.name ?? null,
      apiKeyId: auth.apiKey?.id ?? null,
      route,
    };

    if (isHardDeleteRequest(url, req.body)) {
      return from(
        this.writeLog.record({
          ...base,
          outcome: 'refused',
          targetIds: collectTargetIds(req.body, null),
        }),
      ).pipe(
        mergeMap(() => {
          throw new ForbiddenException(
            'Bots cannot permanently delete. Move it to trash instead.',
          );
        }),
      );
    }

    return next.handle().pipe(
      tap((result) => {
        void this.writeLog.record({
          ...base,
          outcome: 'ok',
          targetIds: collectTargetIds(req.body, result),
        });
      }),
    );
  }
}
