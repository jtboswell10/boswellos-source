// BoswellOS: our own API key validation (AGPL-3.0). Replaces the enterprise
// module the JWT strategy would otherwise require. Keys belong to bot users.
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { JwtApiKeyPayload } from '../../core/auth/dto/jwt-payload';
import { isUserDisabled } from '../../common/helpers';

export type ApiKeyScopeName = 'read' | 'write';

export interface ValidatedApiKey {
  id: string;
  name: string | null;
  scopes: ApiKeyScopeName[];
}

// last_used_at is written at most once per key per interval.
export const LAST_USED_THROTTLE_MS = 60 * 1000;

export function normalizeScopes(raw: unknown): ApiKeyScopeName[] {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = [value];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.filter(
    (s): s is ApiKeyScopeName => s === 'read' || s === 'write',
  );
}

export function isExpired(expiresAt: Date | string | null, now = new Date()) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() <= now.getTime();
}

@Injectable()
export class ApiKeyService {
  private readonly logger = new Logger('BoswellApiKeyService');
  private readonly lastTouched = new Map<string, number>();

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly userRepo: UserRepo,
    private readonly workspaceRepo: WorkspaceRepo,
  ) {}

  async validateApiKey(payload: JwtApiKeyPayload) {
    if (!payload?.apiKeyId || !payload.sub || !payload.workspaceId) {
      throw new UnauthorizedException();
    }

    const key = await this.db
      .selectFrom('apiKeys')
      .select([
        'id',
        'name',
        'creatorId',
        'workspaceId',
        'expiresAt',
        'deletedAt',
        'scopes',
      ])
      .where('id', '=', payload.apiKeyId)
      .executeTakeFirst();

    if (
      !key ||
      key.deletedAt ||
      key.workspaceId !== payload.workspaceId ||
      key.creatorId !== payload.sub ||
      isExpired(key.expiresAt as any)
    ) {
      throw new UnauthorizedException('Invalid API key');
    }

    const workspace = await this.workspaceRepo.findById(payload.workspaceId);
    if (!workspace) {
      throw new UnauthorizedException();
    }

    const user = await this.userRepo.findById(payload.sub, payload.workspaceId, {
      includeTimezone: true,
    });
    if (!user || isUserDisabled(user)) {
      throw new UnauthorizedException();
    }

    this.touch(key.id);

    const apiKey: ValidatedApiKey = {
      id: key.id,
      name: key.name,
      scopes: normalizeScopes(key.scopes),
    };

    return { user, workspace, apiKey };
  }

  private touch(apiKeyId: string) {
    const now = Date.now();
    const last = this.lastTouched.get(apiKeyId) ?? 0;
    if (now - last < LAST_USED_THROTTLE_MS) return;
    this.lastTouched.set(apiKeyId, now);

    this.db
      .updateTable('apiKeys')
      .set({ lastUsedAt: new Date() })
      .where('id', '=', apiKeyId)
      .execute()
      .catch((err) =>
        this.logger.warn(`Failed to update last_used_at: ${err?.message}`),
      );
  }
}
