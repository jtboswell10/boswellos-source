// BoswellOS page templates (AGPL-3.0).
// A template is a saved copy of one page's title, icon and body. See
// docs/boswell/templates-contract.md. Every miss on a template is a 404 that
// does not say whether it exists.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { validate as isUuid, v7 as uuid7 } from 'uuid';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { PageService } from '../../core/page/services/page.service';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { TransclusionService } from '../../core/page/transclusion/transclusion.service';
import { StorageService } from '../../integrations/storage/storage.service';
import { AUDIT_SERVICE, IAuditService } from '../../integrations/audit/audit.service';
import { AuditEvent, AuditResource } from '../../common/events/audit-events';
import { getPageTitle } from '../../common/helpers';
import { createYdocFromJson } from '../../common/helpers/prosemirror/utils';
import { jsonToText } from '../../collaboration/collaboration.util';
import { SpaceRole, UserRole } from '../../common/helpers/types/permission';
import {
  ApplyTemplateDto,
  DESCRIPTION_MAX,
  ListTemplatesDto,
  ReplaceTemplateDto,
  SavePageTemplateDto,
  TEMPLATES_PER_WORKSPACE,
  TITLE_MAX,
  UpdateTemplateDto,
  UseTemplateDto,
} from './templates.dto';
import { isEmptyDoc, prepareCopy, referencedAttachmentIds } from './templates.copy';
import { BoswellTemplatesRepo, FileCopyRow, TemplateRow } from './templates.repo';
import { findStarter, isStarterId, listStarters, Starter } from './starters';

export interface TemplateDto {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  spaceId: string | null;
  spaceName?: string;
  builtIn: boolean;
  creatorName?: string;
  updatedAt?: string;
  canManage: boolean;
}

interface Resolved {
  dto: TemplateDto;
  content?: any;
  row?: TemplateRow;
}

interface FileTarget {
  workspaceId: string;
  userId: string;
  spaceId: string | null;
  pageId?: string;
  templateId?: string;
}

export const NOT_FOUND = 'Template not found';
export const DATABASES_NOT_SAVEABLE = "Databases can't be saved as templates yet.";
export const PAGE_NOT_EMPTY = 'This page already has content.';

const isWorkspaceAdmin = (user: User) =>
  user.role === UserRole.OWNER || user.role === UserRole.ADMIN;

@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(
    private readonly repo: BoswellTemplatesRepo,
    private readonly pageRepo: PageRepo,
    private readonly pageAccess: PageAccessService,
    private readonly pageService: PageService,
    private readonly spaceMembers: SpaceMemberRepo,
    private readonly spaces: SpaceRepo,
    private readonly storage: StorageService,
    private readonly transclusions: TransclusionService,
    @Inject(AUDIT_SERVICE) private readonly audit: IAuditService,
  ) {}

  // ---- reading ----

  async list(user: User, ws: Workspace, dto: ListTemplatesDto) {
    const memberOf = await this.spaceMembers.getUserSpaceIds(user.id);
    const spaceIds = dto.spaceId ? memberOf.filter((id) => id === dto.spaceId) : memberOf;
    const rows = await this.repo.listLive(ws.id, spaceIds);

    const rowSpaceIds = [...new Set(rows.map((r) => r.spaceId).filter(Boolean))] as string[];
    const roleRows = await this.spaceMembers.getUserRolesForSpaces(user.id, rowSpaceIds);
    const rolesBySpace = new Map<string, string[]>();
    for (const r of roleRows) {
      rolesBySpace.set(r.spaceId, [...(rolesBySpace.get(r.spaceId) ?? []), r.role]);
    }

    const items = [
      ...listStarters().map((s) => this.starterDto(s)),
      ...rows.map((r) => this.rowDto(r, user, rolesBySpace.get(r.spaceId ?? '') ?? [])),
    ].sort(
      (a, b) =>
        a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || a.id.localeCompare(b.id),
    );
    return { items };
  }

  async get(user: User, ws: Workspace, templateId: string) {
    const found = await this.resolve(templateId, user, ws, true);
    return { ...found.dto, content: found.content ?? null };
  }

  // ---- saving ----

  async savePage(user: User, ws: Workspace, dto: SavePageTemplateDto): Promise<TemplateDto> {
    const title = this.cleanTitle(dto.title);
    const description = this.cleanDescription(dto.description);
    const page = await this.sourcePage(dto.pageId, user, ws);
    await this.assertCanSaveTo(dto.spaceId, user, ws);

    if ((await this.repo.countLive(ws.id)) >= TEMPLATES_PER_WORKSPACE) {
      throw new BadRequestException(
        `A workspace can have up to ${TEMPLATES_PER_WORKSPACE} templates. Delete one first.`,
      );
    }

    const id = uuid7();
    const { body, files, idMap } = await this.bodyFromPage(page, ws.id);
    await this.repo.insert({
      id,
      title,
      description,
      icon: page.icon ?? null,
      ...body,
      spaceId: dto.spaceId,
      workspaceId: ws.id,
      userId: user.id,
    });
    await this.copyFiles(files, idMap, {
      workspaceId: ws.id,
      userId: user.id,
      spaceId: dto.spaceId,
      templateId: id,
    });
    return (await this.resolve(id, user, ws, false)).dto;
  }

  async update(user: User, ws: Workspace, dto: UpdateTemplateDto): Promise<TemplateDto> {
    const found = await this.manageable(dto.templateId, user, ws);
    const fields: { title?: string; description?: string | null; icon?: string | null } = {};
    if (dto.title !== undefined) fields.title = this.cleanTitle(dto.title);
    if (dto.description !== undefined) fields.description = this.cleanDescription(dto.description);
    if (dto.icon !== undefined) fields.icon = dto.icon.trim() || null;
    if (Object.keys(fields).length) {
      await this.repo.updateFields(found.dto.id, ws.id, user.id, fields);
    }
    return (await this.resolve(found.dto.id, user, ws, false)).dto;
  }

  async replace(user: User, ws: Workspace, dto: ReplaceTemplateDto): Promise<TemplateDto> {
    const found = await this.manageable(dto.templateId, user, ws);
    const page = await this.sourcePage(dto.pageId, user, ws);
    const { body, files, idMap } = await this.bodyFromPage(page, ws.id);
    await this.repo.replaceBody(found.dto.id, ws.id, user.id, {
      content: body.content,
      ydoc: body.ydoc,
      textContent: body.textContent,
      icon: page.icon ?? null,
    });
    await this.copyFiles(files, idMap, {
      workspaceId: ws.id,
      userId: user.id,
      spaceId: found.dto.spaceId,
      templateId: found.dto.id,
    });
    return (await this.resolve(found.dto.id, user, ws, false)).dto;
  }

  async remove(user: User, ws: Workspace, templateId: string) {
    const found = await this.manageable(templateId, user, ws);
    await this.repo.softDelete(found.dto.id, ws.id);
    return { success: true };
  }

  // ---- using ----

  async use(user: User, ws: Workspace, dto: UseTemplateDto) {
    const found = await this.resolve(dto.templateId, user, ws, true);

    let parent: Page | undefined;
    if (dto.parentPageId) {
      parent = await this.pageRepo.findById(dto.parentPageId);
      if (!parent || parent.deletedAt || parent.workspaceId !== ws.id || parent.spaceId !== dto.spaceId) {
        throw new NotFoundException('Parent page not found');
      }
      await this.pageAccess.validateCanEdit(parent, user);
    } else {
      await this.pageAccess.validateCanCreate(dto.spaceId, user);
    }

    const copy = await this.copyOfTemplate(found, ws.id);
    const page = await this.pageService.create(user.id, ws.id, {
      spaceId: dto.spaceId,
      parentPageId: parent?.id,
      title: found.dto.title,
      icon: found.dto.icon ?? undefined,
      content: copy.content,
      format: 'json',
    } as any);

    await this.copyFiles(copy.files, copy.idMap, {
      workspaceId: ws.id,
      userId: user.id,
      spaceId: dto.spaceId,
      pageId: page.id,
    });
    await this.indexTransclusions(page.id, ws.id, copy.content);

    this.audit.log({
      event: AuditEvent.PAGE_CREATED,
      resourceType: AuditResource.PAGE,
      resourceId: page.id,
      spaceId: page.spaceId,
      changes: { after: { title: getPageTitle(page.title), spaceId: page.spaceId } },
    });

    const { canEdit, hasRestriction } = await this.pageAccess.validateCanViewWithPermissions(page, user);
    return { ...page, permissions: { canEdit, hasRestriction } };
  }

  /** Fills an empty page the person can edit. Written through the collaboration server. */
  async apply(user: User, ws: Workspace, dto: ApplyTemplateDto) {
    const found = await this.resolve(dto.templateId, user, ws, true);
    const page = await this.pageRepo.findById(dto.pageId, { includeContent: true });
    if (!page || page.deletedAt || page.workspaceId !== ws.id) {
      throw new NotFoundException('Page not found');
    }
    const { hasRestriction } = await this.pageAccess.validateCanEdit(page, user);
    if (page.isBase) throw new BadRequestException("Databases can't be filled from a template.");

    // the person has the page open: what they see is the live copy
    const live = await this.pageService.getLiveContent(page.id);
    if (!isEmptyDoc(page.content) || !isEmptyDoc(live)) {
      throw new ConflictException(PAGE_NOT_EMPTY);
    }

    const copy = await this.copyOfTemplate(found, ws.id);
    // files first, so the images resolve the moment the content appears
    await this.copyFiles(copy.files, copy.idMap, {
      workspaceId: ws.id,
      userId: user.id,
      spaceId: page.spaceId,
      pageId: page.id,
    });
    const updated = await this.pageService.update(
      page,
      {
        pageId: page.id,
        title: page.title?.trim() ? undefined : found.dto.title,
        icon: page.icon ? undefined : (found.dto.icon ?? undefined),
        content: copy.content,
        operation: 'replace',
        format: 'json',
      } as any,
      user,
    );
    return { ...updated, permissions: { canEdit: true, hasRestriction } };
  }

  // ---- lookups and permissions ----

  private starterDto(s: Starter): TemplateDto {
    return {
      id: s.id,
      title: s.title,
      description: s.description,
      icon: s.icon,
      spaceId: null,
      builtIn: true,
      canManage: false,
    };
  }

  private canManage(row: TemplateRow, user: User, roles: string[]): boolean {
    const mine = row.creatorId === user.id;
    if (!row.spaceId) return mine || isWorkspaceAdmin(user);
    // a workspace admin still needs a role in the space
    if (!roles.length) return false;
    return mine || roles.includes(SpaceRole.ADMIN) || isWorkspaceAdmin(user);
  }

  private rowDto(row: TemplateRow, user: User, roles: string[]): TemplateDto {
    const dto: TemplateDto = {
      id: row.id,
      title: row.title ?? '',
      description: row.description ?? null,
      icon: row.icon ?? null,
      spaceId: row.spaceId ?? null,
      builtIn: false,
      canManage: this.canManage(row, user, roles),
    };
    if (row.spaceName) dto.spaceName = row.spaceName;
    if (row.creatorName) dto.creatorName = row.creatorName;
    if (row.updatedAt) {
      dto.updatedAt = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt);
    }
    return dto;
  }

  /** A template this person may see, or a 404. */
  private async resolve(
    templateId: string,
    user: User,
    ws: Workspace,
    withContent: boolean,
  ): Promise<Resolved> {
    if (isStarterId(templateId)) {
      const starter = findStarter(templateId);
      if (!starter) throw new NotFoundException(NOT_FOUND);
      return { dto: this.starterDto(starter), content: withContent ? starter.content : undefined };
    }
    if (!isUuid(templateId)) throw new NotFoundException(NOT_FOUND);

    const row = await this.repo.findLive(templateId, ws.id, withContent);
    if (!row) throw new NotFoundException(NOT_FOUND);

    let roles: string[] = [];
    if (row.spaceId) {
      const found = await this.spaceMembers.getUserSpaceRoles(user.id, row.spaceId);
      roles = (found ?? []).map((r) => r.role);
      if (!roles.length) throw new NotFoundException(NOT_FOUND);
    }
    return { dto: this.rowDto(row, user, roles), content: row.content, row };
  }

  private async manageable(templateId: string, user: User, ws: Workspace): Promise<Resolved> {
    const found = await this.resolve(templateId, user, ws, false);
    if (found.dto.builtIn || !found.dto.canManage) throw new NotFoundException(NOT_FOUND);
    return found;
  }

  private async assertCanSaveTo(spaceId: string | null, user: User, ws: Workspace) {
    if (spaceId === null) {
      if (!isWorkspaceAdmin(user)) {
        throw new ForbiddenException('Only a workspace owner or admin can save a template for everyone.');
      }
      return;
    }
    const space = await this.spaces.findById(spaceId, ws.id);
    if (!space) throw new NotFoundException('Space not found');
    const roles = ((await this.spaceMembers.getUserSpaceRoles(user.id, spaceId)) ?? []).map((r) => r.role);
    if (!roles.includes(SpaceRole.ADMIN) && !roles.includes(SpaceRole.WRITER)) {
      throw new ForbiddenException('You need to be a writer in this space to save a template here.');
    }
  }

  private async sourcePage(pageId: string, user: User, ws: Workspace): Promise<Page> {
    const page = await this.pageRepo.findById(pageId, { includeContent: true });
    if (!page || page.deletedAt || page.workspaceId !== ws.id) {
      throw new NotFoundException('Page not found');
    }
    await this.pageAccess.validateCanView(page, user);
    if (page.isBase) throw new BadRequestException(DATABASES_NOT_SAVEABLE);
    return page;
  }

  private cleanTitle(value: string): string {
    const title = (value ?? '').trim();
    if (!title) throw new BadRequestException('Give the template a title.');
    if (title.length > TITLE_MAX) {
      throw new BadRequestException(`The title can be up to ${TITLE_MAX} characters.`);
    }
    return title;
  }

  private cleanDescription(value: string | undefined): string | null {
    const description = (value ?? '').trim();
    if (description.length > DESCRIPTION_MAX) {
      throw new BadRequestException(`The description can be up to ${DESCRIPTION_MAX} characters.`);
    }
    return description || null;
  }

  // ---- copying ----

  private async bodyFromPage(page: Page, workspaceId: string) {
    const live = await this.pageService.getLiveContent(page.id);
    const source = live ?? page.content;
    const owned = await this.repo.filesOwnedByPage(page.id, workspaceId, referencedAttachmentIds(source));
    const prepared = prepareCopy(source, new Set(owned.map((f) => f.id)));
    return {
      body: {
        content: prepared.content,
        ydoc: createYdocFromJson(prepared.content),
        textContent: jsonToText(prepared.content),
      },
      files: owned,
      idMap: prepared.idMap,
    };
  }

  private async copyOfTemplate(found: Resolved, workspaceId: string) {
    if (!found.row) {
      // a starter has no files
      return { content: found.content, files: [] as any[], idMap: new Map<string, string>() };
    }
    const owned = await this.repo.filesOwnedByTemplate(
      found.row.id,
      workspaceId,
      referencedAttachmentIds(found.content),
    );
    const prepared = prepareCopy(found.content, new Set(owned.map((f) => f.id)));
    return { content: prepared.content, files: owned, idMap: prepared.idMap };
  }

  /** A file that can't be copied is logged and skipped; the copy never points at the source's file. */
  private async copyFiles(
    files: Array<{
      id: string;
      type: string | null;
      diagramType: string | null;
      filePath: string;
      fileName: string;
      fileSize: any;
      mimeType: string | null;
      fileExt: string;
    }>,
    idMap: Map<string, string>,
    target: FileTarget,
  ) {
    for (const file of files) {
      const newId = idMap.get(file.id);
      if (!newId) continue;
      const newPath = file.filePath.replace(file.id, newId);
      let stored = false;
      try {
        await this.storage.copy(file.filePath, newPath);
        stored = true;
        const row: FileCopyRow = {
          id: newId,
          type: file.type,
          diagramType: file.diagramType,
          filePath: newPath,
          fileName: file.fileName,
          fileSize: file.fileSize,
          mimeType: file.mimeType,
          fileExt: file.fileExt,
          creatorId: target.userId,
          workspaceId: target.workspaceId,
          pageId: target.pageId ?? null,
          templateId: target.templateId ?? null,
          spaceId: target.spaceId,
        };
        await this.repo.insertFile(row);
      } catch (err) {
        this.logger.error(`Template copy: failed to copy attachment ${file.id}`, err as any);
        if (stored) {
          await this.storage.delete(newPath).catch(() => undefined);
        }
      }
    }
  }

  private async indexTransclusions(pageId: string, workspaceId: string, content: any) {
    const pages = [{ id: pageId, workspaceId, content }];
    try {
      await this.transclusions.insertTransclusionsForPages(pages);
      await this.transclusions.insertReferencesForPages(pages);
    } catch (err) {
      this.logger.error('Failed to index transclusions for a page made from a template', err as any);
    }
  }
}
