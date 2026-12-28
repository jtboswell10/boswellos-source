// BoswellOS page sharing (AGPL-3.0).
// Every guest answer is private: never cached, never indexed, no referrer.
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';

@Injectable()
export class GuestHeadersInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const res = context.switchToHttp().getResponse();
    res?.header?.('Cache-Control', 'no-store');
    res?.header?.('Referrer-Policy', 'no-referrer');
    res?.header?.('X-Robots-Tag', 'noindex, nofollow');
    return next.handle();
  }
}
