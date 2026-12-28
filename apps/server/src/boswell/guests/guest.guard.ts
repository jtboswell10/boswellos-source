// BoswellOS page sharing (AGPL-3.0).
// Runs on every guest route after the first three. Re-reads session, grant
// and page from the database each time, so a revoke, a role change or a
// trashed page applies on the very next request.
import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { validate as isUuid } from 'uuid';
import { GUEST_COOKIE } from './guest.constants';
import { hashSessionToken } from './guest.crypto';
import { GuestAccessService } from './guest-access.service';
import { GuestRepo } from './guest.repo';
import { GuestContext } from './guest.types';

export const GUEST_REQUEST_KEY = 'bosGuestContext';

@Injectable()
export class GuestGuard implements CanActivate {
  constructor(
    private readonly access: GuestAccessService,
    private readonly repo: GuestRepo,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const grantId = req.params?.grantId;
    const workspaceId: string | undefined = req.raw?.workspaceId ?? req.raw?.workspace?.id;
    const token: unknown = req.cookies?.[GUEST_COOKIE];

    // One answer for every miss: no cookie, wrong grant, revoked, trashed page.
    if (
      typeof grantId !== 'string' ||
      !isUuid(grantId) ||
      !workspaceId ||
      typeof token !== 'string' ||
      token.length < 20 ||
      token.length > 200
    ) {
      throw new NotFoundException();
    }

    const guest = await this.access.findLiveBySessionHash(
      grantId,
      workspaceId,
      hashSessionToken(token),
    );
    if (!guest) throw new NotFoundException();

    (req as any)[GUEST_REQUEST_KEY] = guest;
    try {
      // "last seen" is a nicety: it never slows or fails a request
      void Promise.resolve(this.repo.touchLastSeen(guest.grantId)).catch(() => undefined);
    } catch {
      // ignored
    }
    return true;
  }
}

export function guestOf(req: any): GuestContext {
  return req[GUEST_REQUEST_KEY] as GuestContext;
}
