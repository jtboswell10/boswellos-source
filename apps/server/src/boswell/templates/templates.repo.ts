// BoswellOS page templates (AGPL-3.0).
// Our own queries on the open `templates` table. Every read filters
// deleted_at (the upstream repo's reads do not) and deleting is a soft delete.
import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { Attachment } from '@docmost/db/types/entity.types';

export interface TemplateRow {
  id: string;
  title: string | null;
  description: string | null;
  icon: string | null;
  spaceId: string | null;
  workspaceId: string;
  creatorId: string | null;
  updatedAt: Date;
  creatorName: string | null;
  spaceName: string | null;
  content?: any;
}

export interface TemplateWrite {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  content: any;
  ydoc: Buffer | null;
  textContent: string;
  spaceId: string | null;
  workspaceId: string;
  userId: string;
}

export interface FileCopyRow {
  id: string;
  type: string | null;
  diagramType: string | null;
  filePath: string;
  fileName: string;
  fileSize: any;
  mimeType: string | null;
  fileExt: string;
  creatorId: string;
  workspaceId: string;
  pageId: string | null;
  templateId: string | null;
  spaceId: string | null;
}

@Injectable()
export class BoswellTemplatesRepo {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  private base(workspaceId: string, withContent: boolean) {
    return this.db
      .selectFrom('templates')
      .leftJoin('users', 'users.id', 'templates.creatorId')
      .leftJoin('spaces', 'spaces.id', 'templates.spaceId')
      .select([
        'templates.id',
        'templates.title',
        'templates.description',
        'templates.icon',
        'templates.spaceId',
        'templates.workspaceId',
        'templates.creatorId',
        'templates.updatedAt',
        'users.name as creatorName',
        'spaces.name as spaceName',
      ])
      .$if(withContent, (qb) => qb.select('templates.content'))
      .where('templates.workspaceId', '=', workspaceId)
      .where('templates.deletedAt', 'is', null);
  }

  /** A live template of this workspace, or undefined. */
  async findLive(
    templateId: string,
    workspaceId: string,
    withContent = false,
  ): Promise<TemplateRow | undefined> {
    return (await this.base(workspaceId, withContent)
      .where('templates.id', '=', templateId)
      .executeTakeFirst()) as TemplateRow | undefined;
  }

  /** Whole-workspace templates plus those of the given spaces. */
  async listLive(workspaceId: string, spaceIds: string[]): Promise<TemplateRow[]> {
    return (await this.base(workspaceId, false)
      .where((eb) =>
        spaceIds.length
          ? eb.or([eb('templates.spaceId', 'is', null), eb('templates.spaceId', 'in', spaceIds)])
          : eb('templates.spaceId', 'is', null),
      )
      .orderBy(sql`lower(templates.title)`)
      .orderBy('templates.id')
      .execute()) as TemplateRow[];
  }

  async countLive(workspaceId: string): Promise<number> {
    const row = await this.db
      .selectFrom('templates')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    return Number(row?.n ?? 0);
  }

  async insert(t: TemplateWrite): Promise<void> {
    await this.db
      .insertInto('templates')
      .values({
        id: t.id,
        title: t.title,
        description: t.description,
        icon: t.icon,
        content: t.content,
        ydoc: t.ydoc,
        textContent: t.textContent,
        spaceId: t.spaceId,
        workspaceId: t.workspaceId,
        creatorId: t.userId,
        lastUpdatedById: t.userId,
        collaboratorIds: [t.userId],
      })
      .execute();
  }

  async updateFields(
    templateId: string,
    workspaceId: string,
    userId: string,
    fields: { title?: string; description?: string | null; icon?: string | null },
  ): Promise<void> {
    await this.db
      .updateTable('templates')
      .set({ ...fields, lastUpdatedById: userId, updatedAt: sql<Date>`now()` })
      .where('id', '=', templateId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();
  }

  async replaceBody(
    templateId: string,
    workspaceId: string,
    userId: string,
    body: { content: any; ydoc: Buffer | null; textContent: string; icon: string | null },
  ): Promise<void> {
    await this.db
      .updateTable('templates')
      .set({
        content: body.content,
        ydoc: body.ydoc,
        textContent: body.textContent,
        icon: body.icon,
        lastUpdatedById: userId,
        updatedAt: sql<Date>`now()`,
      })
      .where('id', '=', templateId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();
  }

  /** Soft delete: pages already made from it are unaffected. */
  async softDelete(templateId: string, workspaceId: string): Promise<void> {
    await this.db
      .updateTable('templates')
      .set({ deletedAt: sql<Date>`now()` })
      .where('id', '=', templateId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();
  }

  /** Files in `ids` that the page itself owns (attachments.page_id). */
  async filesOwnedByPage(pageId: string, workspaceId: string, ids: string[]): Promise<Attachment[]> {
    if (!ids.length) return [];
    return this.db
      .selectFrom('attachments')
      .selectAll()
      .where('id', 'in', ids)
      .where('workspaceId', '=', workspaceId)
      .where('pageId', '=', pageId)
      .execute();
  }

  /** Files in `ids` that the template itself owns (attachments.template_id). */
  async filesOwnedByTemplate(
    templateId: string,
    workspaceId: string,
    ids: string[],
  ): Promise<Attachment[]> {
    if (!ids.length) return [];
    return this.db
      .selectFrom('attachments')
      .selectAll()
      .where('id', 'in', ids)
      .where('workspaceId', '=', workspaceId)
      .where('templateId', '=', templateId)
      .execute();
  }

  async insertFile(row: FileCopyRow): Promise<void> {
    await this.db.insertInto('attachments').values(row as any).execute();
  }
}
