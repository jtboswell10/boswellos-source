// BoswellOS page sharing (AGPL-3.0).
// What staff do with guests on a page: list, add, change role, remove, links,
// resend, and the contact lookup. Every call needs the right to edit the page.
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { ShareService } from '../../core/share/share.service';
import { CollabAccessService } from '../../collaboration/services/collab-access.service';
import { BridgeClient } from '../ai/ai-connectors.service';
import { connectorsAllowed, readConnectorSettings } from '../ai/ai-connectors.config';
import { GuestRepo } from './guest.repo';
import { GuestAuthService } from './guest-auth.service';
import { GuestMailService } from './guest-mail.service';
import {
  DATABASES_NOT_SHAREABLE_MESSAGE,
  GuestRole,
  TEXTING_NOT_READY_CODE,
  TEXTING_NOT_READY_MESSAGE,
} from './guest.constants';
import { cleanName, looksLikePhone, normalizeEmail } from './guest.crypto';
import { GrantRow } from './guest.types';

export type ContactsStatus = 'ready' | 'needs_permission' | 'off';

const SHARING_OFF_MESSAGE = 'Sharing is turned off for this space.';
const NEEDS_PERMISSION_MEMORY_MS = 10 * 60_000;

export function toGrantDto(g: GrantRow) {
  return {
    id: g.id,
    email: g.email,
    name: g.name,
    role: g.role,
    createdAt: g.createdAt instanceof Date ? g.createdAt.toISOString() : g.createdAt,
    lastSeenAt: g.lastSeenAt instanceof Date ? g.lastSeenAt.toISOString() : (g.lastSeenAt ?? null),
    invitedBy: { name: g.invitedByName ?? '' },
  };
}

@Injectable()
export class PageGuestsService {
  private bridge = new BridgeClient(() => readConnectorSettings());
  private needsPermissionAt = 0;

  constructor(
    private readonly repo: GuestRepo,
    private readonly pageRepo: PageRepo,
    private readonly pageAccess: PageAccessService,
    private readonly shares: ShareService,
    private readonly auth: GuestAuthService,
    private readonly mail: GuestMailService,
    private readonly collab: CollabAccessService,
  ) {}

  /** The page, in this workspace, not in the trash, that the caller may edit. */
  private async editablePage(pageId: string, user: User, workspace: Workspace): Promise<Page> {
    const page = await this.pageRepo.findById(pageId);
    if (!page || page.workspaceId !== workspace.id || page.deletedAt) {
      throw new NotFoundException('Page not found');
    }
    await this.pageAccess.validateCanEdit(page, user);
    return page;
  }

  private async grantAndPage(grantId: string, user: User, workspace: Workspace) {
    const grant = await this.repo.findGrant(grantId, workspace.id);
    if (!grant) throw new NotFoundException('Guest not found');
    const page = await this.editablePage(grant.pageId, user, workspace);
    return { grant, page };
  }

  private async shareProblem(page: Page, workspace: Workspace): Promise<string | null> {
    if (page.isBase) return DATABASES_NOT_SHAREABLE_MESSAGE;
    if (!(await this.shares.isSharingAllowed(workspace.id, page.spaceId))) return SHARING_OFF_MESSAGE;
    return null;
  }

  private contactsStatus(user: User): ContactsStatus {
    if (!connectorsAllowed(user)) return 'off';
    return Date.now() - this.needsPermissionAt < NEEDS_PERMISSION_MEMORY_MS ? 'needs_permission' : 'ready';
  }

  async list(user: User, workspace: Workspace, pageId: string) {
    const page = await this.editablePage(pageId, user, workspace);
    const problem = await this.shareProblem(page, workspace);
    const grants = await this.repo.listLiveGrants(page.id, workspace.id);
    return {
      guests: grants.map(toGrantDto),
      canShare: !problem,
      ...(problem ? { reason: problem } : {}),
      contacts: this.contactsStatus(user),
    };
  }

  async add(
    user: User,
    workspace: Workspace,
    dto: { pageId: string; contact: string; name?: string; role: GuestRole; sendEmail: boolean },
  ) {
    const page = await this.editablePage(dto.pageId, user, workspace);

    if (looksLikePhone(dto.contact)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: TEXTING_NOT_READY_CODE,
        message: TEXTING_NOT_READY_MESSAGE,
      });
    }
    const problem = await this.shareProblem(page, workspace);
    if (problem) throw new BadRequestException(problem);
    const email = normalizeEmail(dto.contact);
    if (!email) throw new BadRequestException("That doesn't look like an email address.");

    const before = (await this.repo.listLiveGrants(page.id, workspace.id)).find((g) => g.email === email);
    const grant = await this.repo.upsertGrant({
      workspaceId: workspace.id,
      pageId: page.id,
      email,
      name: cleanName(dto.name) || null,
      role: dto.role,
      createdBy: user.id,
    });
    if (before && before.role !== grant.role) this.recheck(grant.id);

    const link = this.auth.linkFor(grant.id, grant.linkVersion);
    const emailed = dto.sendEmail
      ? await this.mail.sendInvitation({
          to: grant.email,
          inviterName: user.name,
          pageTitle: page.title,
          role: grant.role,
          link,
        })
      : false;
    return { guest: toGrantDto(grant), link, emailed };
  }

  async update(user: User, workspace: Workspace, dto: { grantId: string; role: GuestRole }) {
    const { grant } = await this.grantAndPage(dto.grantId, user, workspace);
    await this.repo.updateRole(grant.id, dto.role);
    this.recheck(grant.id);
    return { guest: toGrantDto({ ...grant, role: dto.role }) };
  }

  async remove(user: User, workspace: Workspace, grantId: string) {
    const { grant } = await this.grantAndPage(grantId, user, workspace);
    await this.repo.revoke(grant.id, user.id);
    this.recheck(grant.id);
    return { ok: true };
  }

  async link(user: User, workspace: Workspace, grantId: string) {
    const { grant } = await this.grantAndPage(grantId, user, workspace);
    return { link: this.auth.linkFor(grant.id, grant.linkVersion) };
  }

  async newLink(user: User, workspace: Workspace, grantId: string) {
    const { grant } = await this.grantAndPage(grantId, user, workspace);
    const version = await this.repo.bumpLinkVersion(grant.id);
    if (version === null) throw new NotFoundException('Guest not found');
    this.recheck(grant.id);
    return { link: this.auth.linkFor(grant.id, version) };
  }

  async resend(user: User, workspace: Workspace, grantId: string) {
    const { grant, page } = await this.grantAndPage(grantId, user, workspace);
    const problem = await this.shareProblem(page, workspace);
    if (problem) throw new BadRequestException(problem);
    const emailed = await this.mail.sendInvitation({
      to: grant.email,
      inviterName: user.name,
      pageTitle: page.title,
      role: grant.role,
      link: this.auth.linkFor(grant.id, grant.linkVersion),
    });
    return { emailed };
  }

  async contacts(user: User, query: string) {
    if (!connectorsAllowed(user)) return { contacts: [], status: 'off' as ContactsStatus };
    const q = cleanName(query, 100);
    if (q.length < 2) return { contacts: [], status: this.contactsStatus(user) };
    try {
      const res: any = await this.bridge.callTool('contacts_search', { query: q, max: 8 });
      const needs = Array.isArray(res?.needs_permission) && res.needs_permission.length > 0;
      this.needsPermissionAt = needs ? Date.now() : 0;
      const out: { name: string; email?: string; phone?: string }[] = [];
      for (const c of Array.isArray(res?.contacts) ? res.contacts : []) {
        const name = cleanName(c?.name, 120);
        const emails: string[] = (Array.isArray(c?.emails) ? c.emails : [])
          .map((e: unknown) => normalizeEmail(e))
          .filter(Boolean)
          .slice(0, 3);
        const phones: string[] = (Array.isArray(c?.phones) ? c.phones : [])
          .filter((p: unknown): p is string => typeof p === 'string')
          .map((p: string) => p.slice(0, 30))
          .slice(0, 1);
        if (emails.length === 0 && phones.length === 0) continue;
        if (emails.length === 0) out.push({ name, phone: phones[0] });
        for (const email of emails) out.push({ name, email, ...(phones[0] ? { phone: phones[0] } : {}) });
      }
      return { contacts: out.slice(0, 20), status: (needs ? 'needs_permission' : 'ready') as ContactsStatus };
    } catch {
      // The bridge being down is not the staff member's problem to read about.
      return { contacts: [], status: 'off' as ContactsStatus };
    }
  }

  private recheck(grantId: string) {
    void this.collab.recheckAccess({ guestGrantIds: [grantId] });
  }
}
