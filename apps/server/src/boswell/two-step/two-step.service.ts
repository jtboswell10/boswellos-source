// BoswellOS two-step sign-in (AGPL-3.0). See docs/boswell/two-step-contract.md.
// Nothing here logs or returns a secret, a code or a hash. A secret or code is
// only ever returned to the signed-in person it belongs to, once.
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { UserSessionRepo } from '@docmost/db/repos/session/user-session.repo';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { comparePasswordHash, isUserDisabled } from '../../common/helpers';
import { AuditEvent, AuditResource } from '../../common/events/audit-events';
import { AUDIT_SERVICE, IAuditService } from '../../integrations/audit/audit.service';
import {
  EncryptionPurpose,
  EncryptionService,
} from '../../integrations/encryption/encryption.service';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { MailService } from '../../integrations/mail/mail.service';
import TwoStepNoticeEmail from '@docmost/transactional/emails/two-step-notice-email';
import { SessionService } from '../../core/session/session.service';
import { TokenService } from '../../core/auth/services/token.service';
import { JwtType } from '../../core/auth/dto/jwt-payload';
import { WsService } from '../../ws/ws.service';
import {
  LOCK_MS,
  MAX_WRONG_CODES,
  MSG_LOCKED,
  MSG_SIGN_IN_AGAIN,
  MSG_WRONG_CODE,
  MSG_WRONG_PASSWORD,
  WRONG_CODE_WINDOW_MS,
} from './two-step.constants';
import {
  findRecoveryCode,
  hashRecoveryCode,
  kindOfCode,
  matchAppCode,
  newRecoveryCodes,
  newSecret,
  normalizeCode,
  otpUri,
} from './two-step.crypto';
import { MfaRow, StateRow, TwoStepRepo, TwoStepTx } from './two-step.repo';

type Need = 'enabled' | 'pending' | 'none';
type CodeRule = 'any' | 'app' | 'none';

interface AttemptArgs<T> {
  userId: string;
  need: Need;
  password?: { plain: string; hash: string | null };
  code?: string;
  codeRule: CodeRule;
  onSuccess?: (tx: TwoStepTx, ctx: { mfa: MfaRow | null; state: StateRow; usedRecovery: boolean }) => Promise<T>;
}

type Outcome<T> =
  | { kind: 'ok'; value: T | undefined; usedRecovery: boolean }
  | { kind: 'locked' }
  | { kind: 'password' }
  | { kind: 'code' }
  | { kind: 'state' };

@Injectable()
export class TwoStepService {
  private readonly logger = new Logger(TwoStepService.name);
  /** Replaceable so tests can move time. */
  now: () => Date = () => new Date();

  constructor(
    private readonly repo: TwoStepRepo,
    private readonly encryption: EncryptionService,
    private readonly userRepo: UserRepo,
    private readonly userSessionRepo: UserSessionRepo,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly env: EnvironmentService,
    private readonly ws: WsService,
    @Inject(AUDIT_SERVICE) private readonly audit: IAuditService,
  ) {}

  // ---- signed-in routes ---------------------------------------------------

  async status(user: User) {
    const mfa = await this.repo.readMfa(user.id);
    const enabled = !!(mfa?.isEnabled && mfa.secret);
    return { enabled, recoveryCodesLeft: enabled ? mfa!.backupCodes.length : 0 };
  }

  async start(user: User, password: string) {
    const out = await this.attempt<string | null>({
      userId: user.id,
      need: 'none',
      password: await this.passwordFor(user, password),
      codeRule: 'none',
      onSuccess: async (tx, { state }) => {
        const secret = newSecret();
        const stored = await tx.startPending(
          user.id,
          user.workspaceId,
          this.encryption.encrypt(secret, EncryptionPurpose.TWO_STEP_SECRETS),
        );
        if (!stored) return null;
        // A new secret starts its own count of used steps.
        state.lastUsedStep = null;
        return secret;
      },
    });
    this.throwIfFailed(out, { state: 'Two-step sign-in is already on.' });
    const secret = (out as any).value as string | null;
    if (!secret) throw new ConflictException('Two-step sign-in is already on.');
    return { secret, uri: otpUri(secret, user.email) };
  }

  async enable(user: User, code: string, currentSessionId?: string) {
    const out = await this.attempt<string[]>({
      userId: user.id,
      need: 'pending',
      code,
      codeRule: 'app',
      onSuccess: async (tx) => {
        const codes = newRecoveryCodes();
        await tx.activate(user.id, codes.map((c) => this.hash(c)));
        return codes;
      },
    });
    this.throwIfFailed(out, { state: 'Start again to turn on two-step sign-in.' });

    // Whatever is signed in elsewhere signed in without a second step.
    if (currentSessionId) {
      await this.userSessionRepo.deleteAllExceptCurrent(currentSessionId, user.id, user.workspaceId);
      this.ws.disconnectOtherSessions(user.id, currentSessionId);
    } else {
      await this.userSessionRepo.deleteByUserId(user.id, user.workspaceId);
      this.ws.disconnectUser(user.id);
    }
    this.record(AuditEvent.USER_MFA_ENABLED, user.id);
    this.record(AuditEvent.USER_MFA_BACKUP_CODE_GENERATED, user.id);
    await this.notify(user, 'Two-step sign-in is on', 'Two-step sign-in was turned on for your account. From now on, signing in asks for a code from your authenticator app.');
    return { recoveryCodes: (out as any).value as string[] };
  }

  async replaceRecoveryCodes(user: User, password: string, code: string) {
    const out = await this.attempt<string[]>({
      userId: user.id,
      need: 'enabled',
      password: await this.passwordFor(user, password),
      code,
      codeRule: 'any',
      onSuccess: async (tx) => {
        const codes = newRecoveryCodes();
        await tx.setBackupCodes(user.id, codes.map((c) => this.hash(c)));
        return codes;
      },
    });
    this.throwIfFailed(out, { state: 'Two-step sign-in is off.' });
    this.record(AuditEvent.USER_MFA_BACKUP_CODE_GENERATED, user.id);
    await this.notify(user, 'Your recovery codes were replaced', 'The recovery codes for your two-step sign-in were replaced. The old ones no longer work.');
    return { recoveryCodes: (out as any).value as string[] };
  }

  async disable(user: User, password: string, code: string) {
    const out = await this.attempt<void>({
      userId: user.id,
      need: 'enabled',
      password: await this.passwordFor(user, password),
      code,
      codeRule: 'any',
      onSuccess: async (tx, { state }) => {
        await tx.remove(user.id);
        state.lastUsedStep = null;
      },
    });
    this.throwIfFailed(out, { state: 'Two-step sign-in is off.' });
    this.record(AuditEvent.USER_MFA_DISABLED, user.id);
    await this.notify(user, 'Two-step sign-in is off', 'Two-step sign-in was turned off for your account. If this was not you, change your password right away.');
    return { enabled: false };
  }

  // ---- second step of sign-in (public, needs the pending cookie) ----------

  async verify(workspace: Workspace, pendingToken: unknown, code: string): Promise<string> {
    if (typeof pendingToken !== 'string' || !pendingToken) {
      throw new UnauthorizedException(MSG_SIGN_IN_AGAIN);
    }
    let payload: any;
    try {
      payload = await this.tokens.verifyJwt(pendingToken, JwtType.MFA_TOKEN);
    } catch {
      throw new UnauthorizedException(MSG_SIGN_IN_AGAIN);
    }
    if (!payload?.sub || payload.workspaceId !== workspace.id) {
      throw new UnauthorizedException(MSG_SIGN_IN_AGAIN);
    }
    const user = await this.userRepo.findById(payload.sub, workspace.id);
    if (!user || isUserDisabled(user)) throw new UnauthorizedException(MSG_SIGN_IN_AGAIN);

    const out = await this.attempt<void>({ userId: user.id, need: 'enabled', code, codeRule: 'any' });
    if (out.kind === 'state') throw new UnauthorizedException(MSG_SIGN_IN_AGAIN);
    this.throwIfFailed(out, {});

    await this.userRepo.updateLastLogin(user.id, workspace.id);
    this.audit.setActorId?.(user.id);
    this.audit.log({
      event: AuditEvent.USER_LOGIN,
      resourceType: AuditResource.USER,
      resourceId: user.id,
      metadata: { source: 'password', twoStep: true },
    });
    const authToken = await this.sessions.createSessionAndToken(user);

    if (out.kind === 'ok' && out.usedRecovery) {
      await this.notify(user, 'A recovery code was used', 'A recovery code was used to sign in to your account. If this was not you, change your password and turn two-step sign-in off and on again.');
    }
    return authToken;
  }

  // ---- the one place a code or password is judged -------------------------

  /**
   * One transaction per request, with the person's two-step row locked, so two
   * requests cannot both use the same code. The outcome is returned, not thrown:
   * a wrong guess must commit its count.
   */
  async attempt<T>(a: AttemptArgs<T>): Promise<Outcome<T>> {
    return this.repo.transaction(async (tx): Promise<Outcome<T>> => {
      const now = this.now();
      const state = await tx.lockState(a.userId);

      if (state.lockedUntil && state.lockedUntil > now) return { kind: 'locked' };
      if (state.lockedUntil) {
        state.failedAttempts = 0;
        state.windowStartedAt = null;
        state.lockedUntil = null;
      }

      const mfa = await tx.lockMfa(a.userId);
      if (a.need === 'enabled' && !(mfa?.isEnabled && mfa.secret)) return { kind: 'state' };
      if (a.need === 'pending' && !(mfa && !mfa.isEnabled && mfa.secret)) return { kind: 'state' };

      let failure: 'password' | 'code' | null = null;
      let step: number | null = null;
      let recoveryIndex = -1;

      if (a.password) {
        const good = a.password.hash
          ? await comparePasswordHash(a.password.plain, a.password.hash)
          : false;
        if (!good) failure = 'password';
      }

      if (!failure && a.codeRule !== 'none') {
        const code = normalizeCode(a.code);
        const kind = kindOfCode(code);
        if (kind === 'app' && mfa?.secret) {
          try {
            const secret = this.encryption.decrypt(mfa.secret, EncryptionPurpose.TWO_STEP_SECRETS);
            step = matchAppCode(secret, code, now.getTime());
          } catch {
            step = null;
          }
          // A code for a step already used is as good as wrong.
          if (step === null || (state.lastUsedStep !== null && step <= state.lastUsedStep)) {
            failure = 'code';
          }
        } else if (kind === 'recovery' && a.codeRule === 'any' && mfa) {
          recoveryIndex = findRecoveryCode(this.appSecret(), mfa.backupCodes, code);
          if (recoveryIndex < 0) failure = 'code';
        } else {
          failure = 'code';
        }
      }

      if (failure) {
        const inWindow =
          state.windowStartedAt && now.getTime() - state.windowStartedAt.getTime() < WRONG_CODE_WINDOW_MS;
        state.failedAttempts = inWindow ? state.failedAttempts + 1 : 1;
        if (!inWindow) state.windowStartedAt = now;
        if (state.failedAttempts >= MAX_WRONG_CODES) {
          state.lockedUntil = new Date(now.getTime() + LOCK_MS);
        }
        await tx.saveState(a.userId, state);
        return { kind: failure };
      }

      const usedRecovery = recoveryIndex >= 0;
      if (step !== null) state.lastUsedStep = step;
      if (usedRecovery && mfa) {
        await tx.setBackupCodes(a.userId, mfa.backupCodes.filter((_, i) => i !== recoveryIndex));
      }
      if (a.codeRule !== 'none') {
        state.failedAttempts = 0;
        state.windowStartedAt = null;
        state.lockedUntil = null;
      }
      const value = a.onSuccess ? await a.onSuccess(tx, { mfa, state, usedRecovery }) : undefined;
      await tx.saveState(a.userId, state);
      return { kind: 'ok', value, usedRecovery };
    });
  }

  // ---- helpers ------------------------------------------------------------

  private throwIfFailed(out: Outcome<any>, messages: { state?: string }) {
    if (out.kind === 'ok') return;
    if (out.kind === 'locked') throw new HttpException(MSG_LOCKED, 429);
    if (out.kind === 'password') throw new BadRequestException(MSG_WRONG_PASSWORD);
    if (out.kind === 'code') throw new BadRequestException(MSG_WRONG_CODE);
    throw new BadRequestException(messages.state ?? MSG_WRONG_CODE);
  }

  private async passwordFor(user: User, plain: string) {
    const withPassword = await this.userRepo.findById(user.id, user.workspaceId, { includePassword: true });
    return { plain, hash: withPassword?.password ?? null };
  }

  private appSecret(): string {
    return this.env.getAppSecret();
  }

  private hash(code: string): string {
    return hashRecoveryCode(this.appSecret(), code);
  }

  private record(event: string, userId: string) {
    this.audit.log({ event, resourceType: AuditResource.USER, resourceId: userId } as any);
  }

  /** A notice must never break the request it follows. No code or secret goes in it. */
  private async notify(user: User, subject: string, message: string) {
    try {
      await this.mail.sendToQueue({
        to: user.email,
        subject,
        template: TwoStepNoticeEmail({ username: user.name, message }),
      });
    } catch {
      this.logger.warn('Could not queue a two-step notice');
    }
  }
}
