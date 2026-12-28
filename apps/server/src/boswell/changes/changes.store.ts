// BoswellOS connectors (AGPL-3.0). The only place that writes SQL for the
// change feed and watches. The tables live outside the generated db types, so
// everything here is raw SQL; keys come back camelCased by the database layer.
import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import {
  ChangeKind,
  ChangeRecord,
  UUID_RE,
  WatchActor,
  WatchRecord,
  isoOf,
} from './changes.types';

export interface StoredChange {
  at: Date;
  workspaceId: string;
  spaceId: string;
  kind: ChangeKind;
  pageId: string;
  rowId: string | null;
  actorId: string | null;
  actorIsBot: boolean;
  title: string | null;
  /** Already JSON text, or null. */
  detailJson: string | null;
  /** Set while queued: decide actorIsBot when the batch is written. */
  lookupBot?: boolean;
}

export interface PageBrief {
  id: string;
  slugId: string;
  spaceId: string;
  workspaceId: string;
  title: string | null;
  creatorId: string | null;
  isBase: boolean;
  deletedAt: Date | null;
  parentPageId: string | null;
}

export interface ListOpts {
  workspaceId: string;
  spaceIds: string[];
  /** A space id or slug. */
  space?: string;
  pageId?: string;
  kinds?: string[];
  /** Ascending: rows with seq > afterSeq. */
  afterSeq?: number;
  /** Descending (the newest first): rows with seq < beforeSeq. */
  beforeSeq?: number;
  order: 'asc' | 'desc';
  limit: number;
}

const INSERT_CHUNK = 500;

const toNum = (v: unknown) => Number(v ?? 0);

function mapChange(r: any): ChangeRecord {
  return {
    seq: toNum(r.seq),
    at: isoOf(r.at),
    kind: r.kind,
    spaceId: r.spaceId,
    spaceSlug: r.spaceSlug ?? null,
    pageId: r.pageId,
    slugId: r.slugId ?? null,
    rowId: r.rowId ?? null,
    actorId: r.actorId ?? null,
    actorName: r.actorName ?? null,
    actorIsBot: !!r.actorIsBot,
    title: r.title ?? null,
    detail: typeof r.detail === 'string' ? JSON.parse(r.detail) : (r.detail ?? null),
  };
}

function mapWatch(r: any): WatchRecord {
  return {
    id: r.id,
    targetPageId: r.targetPageId,
    pageTitle: r.pageTitle ?? null,
    slugId: r.slugId ?? null,
    spaceSlug: r.spaceSlug ?? null,
    kinds: r.kinds ?? [],
    instruction: r.instruction,
    actor: r.actor as WatchActor,
    active: !!r.active,
    lastSeq: toNum(r.lastSeq),
    createdBy: r.createdBy ?? null,
    createdByEmail: r.createdByEmail ?? null,
    createdAt: isoOf(r.createdAt),
    updatedAt: isoOf(r.updatedAt),
  };
}

const WATCH_SELECT = sql`
  select w.id, w.target_page_id, p.title as page_title, p.slug_id, s.slug as space_slug,
         w.kinds, w.instruction, w.actor, w.active, w.last_seq::text as last_seq,
         w.created_by, u.email as created_by_email, w.created_at, w.updated_at
  from boswell_watches w
  left join pages p on p.id = w.target_page_id
  left join spaces s on s.id = p.space_id
  left join users u on u.id = w.created_by`;

@Injectable()
export class ChangeStore {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async isReady(): Promise<boolean> {
    const res = await sql<{ ok: number }>`
      select 1 as ok
      where to_regclass('boswell_changes') is not null
        and to_regclass('boswell_watches') is not null`.execute(this.db);
    return res.rows.length > 0;
  }

  // ----------------------------------------------------------------- writes

  /** One INSERT per chunk of rows, so a bulk import costs a handful of statements. */
  async insertMany(rows: StoredChange[]): Promise<void> {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const chunk = rows.slice(i, i + INSERT_CHUNK);
      const values = chunk.map(
        (r) => sql`(
          ${r.at.toISOString()}::timestamptz, ${r.workspaceId}::uuid, ${r.spaceId}::uuid, ${r.kind},
          ${r.pageId}::uuid, ${r.rowId}::uuid, ${r.actorId}::uuid, ${r.actorIsBot}, ${r.title},
          ${r.detailJson}::text::jsonb)`,
      );
      await sql`
        insert into boswell_changes
          (at, workspace_id, space_id, kind, page_id, row_id, actor_id, actor_is_bot, title, detail)
        values ${sql.join(values)}`.execute(this.db);
    }
  }

  /** Deletes up to `limit` rows older than `cutoff`; returns how many went. */
  async pruneBefore(cutoff: Date, limit: number): Promise<number> {
    const res = await sql<{ seq: string }>`
      delete from boswell_changes
      where seq in (select seq from boswell_changes where at < ${cutoff.toISOString()}::timestamptz order by seq limit ${limit})
      returning seq`.execute(this.db);
    return res.rows.length;
  }

  // ---------------------------------------------------------------- lookups

  /** Users that own a live API key: those are the bots. */
  async botUserIds(): Promise<string[]> {
    const res = await sql<{ creatorId: string }>`
      select distinct creator_id from api_keys where deleted_at is null`.execute(this.db);
    return res.rows.map((r) => r.creatorId);
  }

  /** Pages by uuid (or slug id), without content. */
  async pageBriefs(ids: string[]): Promise<PageBrief[]> {
    const uuids = [...new Set(ids.filter((i) => UUID_RE.test(i)).map((i) => i.toLowerCase()))];
    const slugs = [...new Set(ids.filter((i) => !UUID_RE.test(i) && /^[A-Za-z0-9_-]{1,40}$/.test(i)))];
    if (!uuids.length && !slugs.length) return [];
    const res = await sql<any>`
      select id, slug_id, space_id, workspace_id, title, creator_id, is_base, deleted_at, parent_page_id
      from pages
      where id = any(${uuids}::uuid[]) or slug_id = any(${slugs}::text[])`.execute(this.db);
    return res.rows.map((r) => ({
      id: r.id,
      slugId: r.slugId,
      spaceId: r.spaceId,
      workspaceId: r.workspaceId,
      title: r.title ?? null,
      creatorId: r.creatorId ?? null,
      isBase: !!r.isBase,
      deletedAt: r.deletedAt ?? null,
      parentPageId: r.parentPageId ?? null,
    }));
  }

  async maxSeq(workspaceId: string): Promise<number> {
    const res = await sql<{ m: string | null }>`
      select max(seq)::text as m from boswell_changes where workspace_id = ${workspaceId}::uuid`.execute(this.db);
    return toNum(res.rows[0]?.m);
  }

  async list(o: ListOpts): Promise<ChangeRecord[]> {
    const where = [
      sql`c.workspace_id = ${o.workspaceId}::uuid`,
      sql`p.space_id = any(${o.spaceIds}::uuid[])`,
    ];
    if (o.space) where.push(sql`(p.space_id::text = ${o.space} or s.slug = ${o.space})`);
    if (o.pageId) where.push(sql`c.page_id = ${o.pageId}::uuid`);
    if (o.kinds?.length) where.push(sql`c.kind = any(${o.kinds}::text[])`);
    if (o.afterSeq !== undefined) where.push(sql`c.seq > ${o.afterSeq}`);
    if (o.beforeSeq !== undefined) where.push(sql`c.seq < ${o.beforeSeq}`);
    const res = await sql<any>`
      select c.seq::text as seq, c.at, c.kind, p.space_id, s.slug as space_slug, c.page_id, p.slug_id,
             c.row_id, c.actor_id, u.name as actor_name, c.actor_is_bot, p.title, c.detail
      from boswell_changes c
      join pages p on p.id = c.page_id
      left join spaces s on s.id = p.space_id
      left join users u on u.id = c.actor_id
      where ${sql.join(where, sql` and `)}
      order by c.seq ${o.order === 'asc' ? sql`asc` : sql`desc`}
      limit ${o.limit}`.execute(this.db);
    return res.rows.map(mapChange);
  }

  // ---------------------------------------------------------------- watches

  async listWatches(workspaceId: string): Promise<WatchRecord[]> {
    const res = await sql<any>`
      ${WATCH_SELECT}
      where w.workspace_id = ${workspaceId}::uuid
      order by w.created_at, w.id`.execute(this.db);
    return res.rows.map(mapWatch);
  }

  async getWatch(workspaceId: string, id: string): Promise<WatchRecord | null> {
    const res = await sql<any>`
      ${WATCH_SELECT}
      where w.workspace_id = ${workspaceId}::uuid and w.id = ${id}::uuid`.execute(this.db);
    return res.rows[0] ? mapWatch(res.rows[0]) : null;
  }

  async countWatches(workspaceId: string): Promise<number> {
    const res = await sql<{ n: string }>`
      select count(*)::text as n from boswell_watches where workspace_id = ${workspaceId}::uuid`.execute(this.db);
    return toNum(res.rows[0]?.n);
  }

  async insertWatch(w: {
    workspaceId: string;
    targetPageId: string;
    kinds: string[];
    instruction: string;
    actor: WatchActor;
    active: boolean;
    lastSeq: number;
    createdBy: string | null;
  }): Promise<string> {
    const res = await sql<{ id: string }>`
      insert into boswell_watches
        (workspace_id, target_page_id, kinds, instruction, actor, active, last_seq, created_by)
      values (${w.workspaceId}::uuid, ${w.targetPageId}::uuid, ${w.kinds}::text[], ${w.instruction},
              ${w.actor}, ${w.active}, ${w.lastSeq}, ${w.createdBy}::uuid)
      returning id`.execute(this.db);
    return res.rows[0].id;
  }

  async updateWatch(
    workspaceId: string,
    id: string,
    w: { targetPageId: string; kinds: string[]; instruction: string; actor: WatchActor; active: boolean },
  ): Promise<boolean> {
    const res = await sql<{ id: string }>`
      update boswell_watches
      set target_page_id = ${w.targetPageId}::uuid, kinds = ${w.kinds}::text[], instruction = ${w.instruction},
          actor = ${w.actor}, active = ${w.active}, updated_at = now()
      where id = ${id}::uuid and workspace_id = ${workspaceId}::uuid
      returning id`.execute(this.db);
    return res.rows.length > 0;
  }

  /** The inactive switch used by watch_remove. Deletes nothing. */
  async setWatchActive(workspaceId: string, id: string, active: boolean): Promise<boolean> {
    const res = await sql<{ id: string }>`
      update boswell_watches set active = ${active}, updated_at = now()
      where id = ${id}::uuid and workspace_id = ${workspaceId}::uuid
      returning id`.execute(this.db);
    return res.rows.length > 0;
  }

  /** last_seq only ever moves forward. */
  async ackWatch(workspaceId: string, id: string, seq: number): Promise<boolean> {
    const res = await sql<{ id: string }>`
      update boswell_watches set last_seq = greatest(last_seq, ${seq}::bigint), updated_at = now()
      where id = ${id}::uuid and workspace_id = ${workspaceId}::uuid
      returning id`.execute(this.db);
    return res.rows.length > 0;
  }
}
