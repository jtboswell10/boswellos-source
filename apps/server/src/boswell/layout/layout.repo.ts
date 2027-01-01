// BoswellOS layout (AGPL-3.0).
import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';

export interface StoredLayout {
  pinned?: string[];
  hidden?: string[];
  welcomeDismissed?: boolean;
}

const SUGGESTED_MAX = 8;

// Merged inside the UPDATE, so two saves at once, or another setting saved at
// the same time, can't undo each other.
const mergeLayout = (patch: object) => sql<any>`
  COALESCE(settings, '{}'::jsonb) || jsonb_build_object('layout',
    CASE WHEN jsonb_typeof(settings->'layout') = 'object' THEN settings->'layout' ELSE '{}'::jsonb END
    || ${JSON.stringify(patch)}::text::jsonb)`;

@Injectable()
export class LayoutRepo {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceMemberRepo: SpaceMemberRepo,
  ) {}

  async findUserLayout(userId: string, workspaceId: string): Promise<StoredLayout> {
    const row = await this.db
      .selectFrom('users')
      .select('settings')
      .where('id', '=', userId)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
    return (row?.settings as any)?.layout ?? {};
  }

  async mergeUserLayout(userId: string, workspaceId: string, patch: StoredLayout): Promise<void> {
    await this.db
      .updateTable('users')
      .set({ settings: mergeLayout(patch) })
      .where('id', '=', userId)
      .where('workspaceId', '=', workspaceId)
      .execute();
  }

  async findStartPageId(workspaceId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('workspaces')
      .select('settings')
      .where('id', '=', workspaceId)
      .executeTakeFirst();
    return (row?.settings as any)?.layout?.startPageId ?? null;
  }

  async setStartPageId(workspaceId: string, startPageId: string | null): Promise<void> {
    await this.db
      .updateTable('workspaces')
      .set({ settings: mergeLayout({ startPageId }) })
      .where('id', '=', workspaceId)
      .execute();
  }

  /** The person's spaces, the ones they worked in most this month first. Spaces
   * they never wrote in come last, so a new person still gets a menu. */
  async findSuggestedSpaceIds(userId: string, workspaceId: string): Promise<string[]> {
    const touchedAt = sql<Date>`case when pages.last_updated_by_id = ${userId} then pages.updated_at else pages.created_at end`;
    const rows = await this.db
      .selectFrom('spaces')
      .leftJoin('pages', (join) =>
        join
          .onRef('pages.spaceId', '=', 'spaces.id')
          .on('pages.deletedAt', 'is', null)
          .on((eb) =>
            eb.or([
              eb('pages.creatorId', '=', userId),
              eb('pages.lastUpdatedById', '=', userId),
            ]),
          ),
      )
      .select('spaces.id')
      .where('spaces.workspaceId', '=', workspaceId)
      .where(
        'spaces.id',
        'in',
        this.spaceMemberRepo.getUserSpaceIdsQuery(userId, { excludeArchived: true }),
      )
      .groupBy(['spaces.id', 'spaces.name'])
      .orderBy(
        sql`count(pages.id) filter (where ${touchedAt} > now() - interval '30 days')`,
        'desc',
      )
      .orderBy(sql`max(${touchedAt})`, (ob) => ob.desc().nullsLast())
      .orderBy('spaces.name', 'asc')
      .orderBy('spaces.id', 'asc')
      .limit(SUGGESTED_MAX)
      .execute();
    return rows.map((row) => row.id);
  }
}
