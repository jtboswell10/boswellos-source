import {
  Connection,
  Extension,
  Hocuspocus,
  onAuthenticatePayload,
  onConfigurePayload,
} from '@hocuspocus/server';
import { Forbidden } from '@hocuspocus/common';
import {
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { RedisService } from '@nestjs-labs/nestjs-ioredis';
import type { Redis } from 'ioredis';
import { TokenService } from '../../core/auth/services/token.service';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { findHighestUserSpaceRole } from '@docmost/db/repos/space/utils';
import { Page, User } from '@docmost/db/types/entity.types';
import { SpaceRole } from '../../common/helpers/types/permission';
import { isUserDisabled } from '../../common/helpers';
import { getPageId } from '../collaboration.util';
import { COLLAB_ACCESS_RECHECK_CHANNEL } from '../constants';
import { CollabAccessRecheck } from '../services/collab-access.service';
import {
  JwtCollabPayload,
  JwtGuestCollabPayload,
  JwtType,
} from '../../core/auth/dto/jwt-payload';
import { GuestAccessService } from '../../boswell/guests/guest-access.service';

// Nothing announces that a guest's session ran out or that sharing was switched
// off, so open guest connections are also checked on a timer.
const GUEST_SWEEP_MS = 60_000;

type CollabAccess = 'none' | 'read' | 'write';

@Injectable()
export class AuthenticationExtension implements Extension {
  private readonly logger = new Logger(AuthenticationExtension.name);
  private instance: Hocuspocus;
  private subscriber: Redis;
  private guestSweep: NodeJS.Timeout;

  constructor(
    private tokenService: TokenService,
    private userRepo: UserRepo,
    private pageRepo: PageRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly redisService: RedisService,
    private readonly guestAccess: GuestAccessService,
  ) {}

  async onConfigure({ instance }: onConfigurePayload) {
    this.instance = instance;
    this.guestSweep = setInterval(
      () => void this.recheckAllGuests(),
      GUEST_SWEEP_MS,
    );
    this.guestSweep.unref();
    this.subscriber = this.redisService.getOrThrow().duplicate();
    this.subscriber.on('error', () => {});
    this.subscriber.on('message', async (_channel, message) => {
      try {
        await this.recheckAccess(JSON.parse(message));
      } catch (err) {
        this.logger.error({ err }, 'Failed to recheck collab access');
      }
    });
    // resubscribe on every ready, ioredis never replays a SUBSCRIBE that failed while redis was down
    this.subscriber.on('ready', () => {
      this.subscriber
        .subscribe(COLLAB_ACCESS_RECHECK_CHANNEL)
        .catch((err) =>
          this.logger.error({ err }, 'Failed to subscribe to collab rechecks'),
        );
    });
  }

  async onDestroy() {
    clearInterval(this.guestSweep);
    this.subscriber?.disconnect();
  }

  async onAuthenticate(data: onAuthenticatePayload) {
    const { documentName, token } = data;
    const pageId = getPageId(documentName);

    let jwtPayload: JwtCollabPayload;

    try {
      jwtPayload = await this.tokenService.verifyJwt(token, JwtType.COLLAB);
    } catch (error) {
      // BoswellOS page sharing: a guest's token is a different type
      return this.authenticateGuest(data, pageId);
    }

    const userId = jwtPayload.sub;
    const workspaceId = jwtPayload.workspaceId;

    const [user, page] = await Promise.all([
      this.userRepo.findById(userId, workspaceId),
      this.pageRepo.findById(pageId),
    ]);

    if (!user || isUserDisabled(user)) {
      throw new UnauthorizedException();
    }

    // one document per page, so other names for it would load a second copy
    if (
      !page ||
      page.workspaceId !== workspaceId ||
      documentName !== `page.${page.id}`
    ) {
      this.logger.debug(`Page not found: ${pageId}`);
      throw new NotFoundException('Page not found');
    }

    const access = await this.getAccess(user, page);

    if (access === 'none') {
      this.logger.warn(`User ${user.id} not authorized to access page: ${pageId}`);
      throw new UnauthorizedException();
    }

    if (access === 'read') {
      data.connectionConfig.readOnly = true;
    }

    this.logger.debug(`Authenticated user ${user.id} on page ${pageId}`);

    return {
      user,
    };
  }

  // A guest gets one page, only with the edit role, and only while their
  // session and grant are live. The context carries no `user`.
  private async authenticateGuest(data: onAuthenticatePayload, pageId: string) {
    let payload: JwtGuestCollabPayload;
    try {
      payload = await this.tokenService.verifyJwt(
        data.token,
        JwtType.GUEST_COLLAB,
      );
    } catch (error) {
      throw new UnauthorizedException('Invalid collab token');
    }

    const guest = await this.guestAccess.checkCollabGuest({
      sessionId: payload.sessionId,
      grantId: payload.grantId,
      pageId: payload.pageId,
      workspaceId: payload.workspaceId,
    });
    if (
      !guest ||
      payload.pageId !== pageId ||
      data.documentName !== `page.${payload.pageId}`
    ) {
      throw new UnauthorizedException();
    }

    return {
      guest: {
        grantId: payload.grantId,
        sessionId: payload.sessionId,
        pageId: payload.pageId,
        workspaceId: payload.workspaceId,
        name: guest.name,
      },
    };
  }

  async recheckAccess({
    userIds = [],
    pageIds = [],
    spaceIds = [],
    guestGrantIds = [],
  }: CollabAccessRecheck): Promise<void> {
    if (!this.instance?.documents.size) return;

    const recheckUserIds = new Set(userIds);
    const recheckGuestGrantIds = new Set(guestGrantIds);
    const recheckPageIds = new Set<string>();
    for (const pageId of pageIds) {
      // the lookup below skips trashed and deleted pages
      recheckPageIds.add(pageId);
      const pages = await this.pageRepo.getPageAndDescendants(pageId, {
        includeContent: false,
      });
      pages.forEach((page) => recheckPageIds.add(page.id));
    }
    if (spaceIds.length > 0) {
      const openPageIds = [...this.instance.documents.values()].map(
        (document) => getPageId(document.name),
      );
      const spacePageIds = await this.pageRepo.getPageIdsInSpaces(
        openPageIds,
        spaceIds,
      );
      spacePageIds.forEach((id) => recheckPageIds.add(id));
    }

    for (const document of this.instance.documents.values()) {
      const pageId = getPageId(document.name);
      const connections = document.getConnections().filter((connection) => {
        const guest = connection.context?.guest;
        if (guest) {
          return (
            recheckGuestGrantIds.has(guest.grantId) ||
            recheckPageIds.has(pageId)
          );
        }
        const userId = connection.context?.user?.id;
        return (
          userId && (recheckPageIds.has(pageId) || recheckUserIds.has(userId))
        );
      });
      if (connections.length === 0) continue;

      for (const connection of connections) {
        try {
          if (connection.context?.guest) {
            await this.recheckGuestConnection(connection);
            continue;
          }
          await this.recheckConnection(connection, pageId);
        } catch (err) {
          this.logger.error(
            { err },
            `Failed to recheck collab access on ${document.name}`,
          );
        }
      }
    }
  }

  async recheckAllGuests(): Promise<void> {
    for (const document of this.instance?.documents.values() ?? []) {
      for (const connection of document.getConnections()) {
        if (!connection.context?.guest) continue;
        try {
          await this.recheckGuestConnection(connection);
        } catch (err) {
          this.logger.error(
            { err },
            `Failed to recheck guest access on ${document.name}`,
          );
        }
      }
    }
  }

  // A revoked grant, a new link, a role that is no longer edit, a closed
  // session or a trashed page all end the connection.
  private async recheckGuestConnection(connection: Connection): Promise<void> {
    const { grantId, sessionId, pageId, workspaceId } =
      connection.context.guest;
    const guest = await this.guestAccess.checkCollabGuest({
      sessionId,
      grantId,
      pageId,
      workspaceId,
    });
    if (guest) return;

    connection.sendStateless(
      JSON.stringify({ type: 'page.permissions', access: 'none' }),
    );
    connection.readOnly = true;
    connection.close(Forbidden);
  }

  private async recheckConnection(
    connection: Connection,
    pageId: string,
  ): Promise<void> {
    const { id, workspaceId } = connection.context.user;
    const [user, page] = await Promise.all([
      this.userRepo.findById(id, workspaceId),
      this.pageRepo.findById(pageId),
    ]);

    let access: CollabAccess = 'none';
    if (user && !isUserDisabled(user) && page) {
      access = await this.getAccess(user, page);
    }

    if (access === 'write' || (access === 'read' && connection.readOnly)) {
      return;
    }

    connection.sendStateless(
      JSON.stringify({ type: 'page.permissions', access }),
    );
    connection.readOnly = true;
    if (access === 'none') {
      connection.close(Forbidden);
    }
  }

  // a connection outlives this check, so it must not see a stale cached allow
  private async getAccess(user: User, page: Page): Promise<CollabAccess> {
    const [spaceRoles, { hasAnyRestriction, canAccess, canEdit }] =
      await Promise.all([
        this.spaceMemberRepo.getUserSpaceRoles(user.id, page.spaceId, {
          skipCache: true,
        }),
        this.pagePermissionRepo.canUserEditPage(user.id, page.id, {
          skipCache: true,
        }),
      ]);

    const userSpaceRole = findHighestUserSpaceRole(spaceRoles);
    if (!userSpaceRole) return 'none';
    if (hasAnyRestriction && !canAccess) return 'none';

    const canWrite = hasAnyRestriction
      ? canEdit
      : userSpaceRole !== SpaceRole.READER;
    return canWrite && !page.deletedAt ? 'write' : 'read';
  }
}
