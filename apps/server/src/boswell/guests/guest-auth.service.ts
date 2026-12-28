// BoswellOS page sharing (AGPL-3.0).
// The guest sign-in: link key, emailed code, session. Every failure to match
// the grant and key is the same 404, whatever the reason.
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { validate as isUuid } from 'uuid';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { GuestRepo } from './guest.repo';
import { GuestAccessService } from './guest-access.service';
import { GuestMailService } from './guest-mail.service';
import {
  GUEST_CODE_MINUTES,
  GUEST_SESSION_DAYS,
  GUEST_WRONG_ATTEMPTS_PER_DAY,
} from './guest.constants';
import {
  codeMatches,
  hashCode,
  hashSessionToken,
  keyMatches,
  linkKey,
  maskEmail,
  newCode,
  newSessionToken,
} from './guest.crypto';
import { randomUUID } from 'node:crypto';
import { LiveGrantRow } from './guest.types';

export const WRONG_CODE_MESSAGE = "That code didn't work. Ask for a new one.";

@Injectable()
export class GuestAuthService {

  constructor(
    private readonly repo: GuestRepo,
    private readonly access: GuestAccessService,
    private readonly mail: GuestMailService,
    private readonly env: EnvironmentService,
  ) {}

  /** The link people open: `${APP_URL}/guest/<grantId>/<key>`. */
  linkFor(grantId: string, linkVersion: number): string {
    return `${this.env.getAppUrl()}/guest/${grantId}/${linkKey(this.env.getAppSecret(), grantId, linkVersion)}`;
  }

  /** Grant id and key must both match a live grant, or it is the one 404. */
  async resolveLink(grantId: string, key: unknown, workspaceId: string): Promise<LiveGrantRow> {
    if (typeof grantId !== 'string' || !isUuid(grantId)) throw new NotFoundException();
    const grant = await this.access.findLiveGrant(grantId, workspaceId);
    if (!grant || !keyMatches(this.env.getAppSecret(), grant.id, grant.linkVersion, key)) {
      throw new NotFoundException();
    }
    return grant;
  }

  async start(grantId: string, key: unknown, workspaceId: string, cookieToken?: string) {
    const grant = await this.resolveLink(grantId, key, workspaceId);
    let signedIn = false;
    if (cookieToken) {
      const ctx = await this.access.findLiveBySessionHash(
        grant.id,
        workspaceId,
        hashSessionToken(cookieToken),
      );
      signedIn = !!ctx;
    }
    return {
      maskedEmail: maskEmail(grant.email),
      invitedBy: grant.invitedByName ?? null,
      signedIn,
    };
  }

  async sendCode(grantId: string, key: unknown, workspaceId: string) {
    const grant = await this.resolveLink(grantId, key, workspaceId);
    const secret = this.env.getAppSecret();
    const code = newCode();
    const codeId = randomUUID();
    const result = await this.repo.issueCode({
      grantId: grant.id,
      codeId,
      codeHash: hashCode(secret, grant.id, codeId, code),
      expiresAt: new Date(Date.now() + GUEST_CODE_MINUTES * 60_000),
    });
    if (result === 'gone') throw new NotFoundException();
    if (result === 'rate_limited') {
      throw new HttpException(
        'Too many codes were asked for. Please wait a little and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const sent = await this.mail.sendCode(grant.email, code);
    if (!sent) {
      throw new ServiceUnavailableException(
        "We couldn't send the email just now. Please try again in a moment.",
      );
    }
    return { sent: true };
  }

  /** Returns the raw session token (for the cookie) and when it expires. */
  async verify(grantId: string, key: unknown, code: unknown, workspaceId: string) {
    const grant = await this.resolveLink(grantId, key, workspaceId);

    if ((await this.repo.wrongAttemptsToday(grant.id)) >= GUEST_WRONG_ATTEMPTS_PER_DAY) {
      throw new HttpException(
        'Too many wrong codes today. Please try again tomorrow.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // The try is counted first, in one conditional UPDATE, then compared.
    const row = await this.repo.countAttempt(grant.id);
    if (!row) throw new BadRequestException(WRONG_CODE_MESSAGE);
    if (!codeMatches(this.env.getAppSecret(), grant.id, row.id, row.codeHash, code)) {
      throw new BadRequestException(WRONG_CODE_MESSAGE);
    }

    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + GUEST_SESSION_DAYS * 86_400_000);
    const ok = await this.repo.consumeCodeAndCreateSession({
      grantId: grant.id,
      linkVersion: grant.linkVersion,
      codeId: row.id,
      tokenHash: hashSessionToken(token),
      expiresAt,
    });
    if (!ok) throw new BadRequestException(WRONG_CODE_MESSAGE);
    return { token, expiresAt };
  }

  async signOut(sessionId: string): Promise<void> {
    await this.repo.revokeSession(sessionId);
  }
}
