// BoswellOS databases (AGPL-3.0).
// All SQL for databases lives here. Values and ids are always bound
// parameters; the only strings spliced in are fixed fragments from the
// query builder, which binds its own parameters.
import { Injectable } from '@nestjs/common';
import { RawBuilder, sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  CellMap,
  ColumnType,
  PropertyDto,
  RowDto,
  TypeOptions,
  ViewConfig,
  ViewDto,
  ViewType,
} from './tables.types';

type Db = KyselyDB | KyselyTransaction;
type Frag = RawBuilder<unknown>;

const iso = (d: any): string => (d instanceof Date ? d.toISOString() : String(d));

function mapProperty(r: any): PropertyDto {
  return {
    id: r.id,
    pageId: r.pageId,
    name: r.name,
    type: r.type as ColumnType,
    position: r.position,
    isPrimary: !!r.isPrimary,
    typeOptions: (r.typeOptions ?? {}) as TypeOptions,
  };
}

function mapView(r: any): ViewDto {
  return {
    id: r.id,
    pageId: r.pageId,
    name: r.name,
    type: r.type === 'board' ? 'board' : 'table',
    position: r.position,
    config: (r.config ?? {}) as ViewConfig,
  };
}

function mapRow(r: any): RowDto {
  return {
    id: r.id,
    pageId: r.pageId,
    cells: (r.cells ?? {}) as CellMap,
    position: r.position,
    rowPage: r.rpId
      ? { id: r.rpId, slugId: r.rpSlugId, title: r.rpTitle ?? null, icon: r.rpIcon ?? null }
      : null,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  };
}

const ROW_SELECT = sql`
  select r.id, r.page_id, r.cells, r.position, r.created_at, r.updated_at,
         p.id as rp_id, p.slug_id as rp_slug_id, p.title as rp_title, p.icon as rp_icon
  from base_rows r
  join pages dbp on dbp.id = r.page_id
  left join pages p on p.id = r.boswell_page_id
                   and p.deleted_at is null
                   and p.space_id = dbp.space_id`;

@Injectable()
export class TablesRepo {
  constructor(@InjectKysely() readonly db: KyselyDB) {}

  // -------------------------------------------------------------- properties

  async properties(pageId: string, trx?: KyselyTransaction): Promise<PropertyDto[]> {
    const res = await sql<any>`
      select id, page_id, name, type, position, is_primary, type_options
      from base_properties
      where page_id = ${pageId}::uuid and deleted_at is null
      order by position collate "C", id`.execute(dbOrTx(this.db, trx));
    return res.rows.map(mapProperty);
  }

  async insertProperty(
    trx: KyselyTransaction,
    p: {
      id: string;
      pageId: string;
      workspaceId: string;
      name: string;
      type: ColumnType;
      position: string;
      isPrimary: boolean;
      typeOptions: TypeOptions;
    },
  ): Promise<void> {
    await sql`
      insert into base_properties
        (id, page_id, workspace_id, name, type, position, is_primary, type_options)
      values (${p.id}, ${p.pageId}::uuid, ${p.workspaceId}::uuid, ${p.name}, ${p.type},
              ${p.position}, ${p.isPrimary}, ${JSON.stringify(p.typeOptions)}::text::jsonb)`.execute(trx);
  }

  /** Insert the first column and ignore a race with a parallel insert. */
  async insertPropertyIfAbsent(trx: KyselyTransaction, p: Parameters<TablesRepo['insertProperty']>[1]) {
    await sql`
      insert into base_properties
        (id, page_id, workspace_id, name, type, position, is_primary, type_options)
      values (${p.id}, ${p.pageId}::uuid, ${p.workspaceId}::uuid, ${p.name}, ${p.type},
              ${p.position}, ${p.isPrimary}, ${JSON.stringify(p.typeOptions)}::text::jsonb)
      on conflict do nothing`.execute(trx);
  }

  async updateProperty(
    trx: KyselyTransaction,
    pageId: string,
    id: string,
    patch: { name?: string; type?: ColumnType; typeOptions?: TypeOptions; position?: string },
  ): Promise<void> {
    await sql`
      update base_properties set
        name = coalesce(${patch.name ?? null}::text, name),
        type = coalesce(${patch.type ?? null}::text, type),
        type_options = coalesce(${patch.typeOptions ? JSON.stringify(patch.typeOptions) : null}::text::jsonb, type_options),
        position = coalesce(${patch.position ?? null}::text, position),
        schema_version = schema_version + 1,
        updated_at = now()
      where page_id = ${pageId}::uuid and id = ${id} and deleted_at is null`.execute(trx);
  }

  async softDeleteProperty(trx: KyselyTransaction, pageId: string, id: string): Promise<void> {
    await sql`
      update base_properties set deleted_at = now(), updated_at = now()
      where page_id = ${pageId}::uuid and id = ${id} and deleted_at is null`.execute(trx);
  }

  async bumpSchema(trx: KyselyTransaction, pageId: string): Promise<void> {
    await sql`
      update pages set base_schema_version = base_schema_version + 1, updated_at = now()
      where id = ${pageId}::uuid`.execute(trx);
  }

  /** Touch the page at most once a minute so row writes do not churn it. */
  async touchPage(trx: KyselyTransaction, pageId: string): Promise<void> {
    await sql`
      update pages set updated_at = now()
      where id = ${pageId}::uuid and updated_at < now() - interval '1 minute'`.execute(trx);
  }

  async lockPage(trx: KyselyTransaction, pageId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtext(${'tables:' + pageId}))`.execute(trx);
  }

  /** True once the BoswellOS migration that adds base_rows.boswell_page_id has run. */
  async isReady(): Promise<boolean> {
    const res = await sql<{ ok: number }>`
      select 1 as ok from pg_attribute
      where attrelid = to_regclass('base_rows') and attname = 'boswell_page_id' and not attisdropped`.execute(this.db);
    return res.rows.length > 0;
  }

  // ------------------------------------------------------------------- views

  async views(pageId: string, trx?: KyselyTransaction): Promise<ViewDto[]> {
    const res = await sql<any>`
      select id, page_id, name, type, position, config
      from base_views where page_id = ${pageId}::uuid
      order by position collate "C", id`.execute(dbOrTx(this.db, trx));
    return res.rows.map(mapView);
  }

  async insertView(
    trx: KyselyTransaction,
    v: { pageId: string; workspaceId: string; creatorId: string; name: string; type?: ViewType; position: string; config: ViewConfig },
  ): Promise<ViewDto> {
    const res = await sql<any>`
      insert into base_views (page_id, workspace_id, creator_id, name, type, position, config)
      values (${v.pageId}::uuid, ${v.workspaceId}::uuid, ${v.creatorId}::uuid, ${v.name}, ${v.type ?? 'table'},
              ${v.position}, ${JSON.stringify(v.config)}::text::jsonb)
      returning id, page_id, name, type, position, config`.execute(trx);
    return mapView(res.rows[0]);
  }

  async updateView(
    trx: KyselyTransaction,
    pageId: string,
    id: string,
    patch: { name?: string; config?: ViewConfig; position?: string },
  ): Promise<ViewDto> {
    const res = await sql<any>`
      update base_views set
        name = coalesce(${patch.name ?? null}::text, name),
        config = coalesce(${patch.config ? JSON.stringify(patch.config) : null}::text::jsonb, config),
        position = coalesce(${patch.position ?? null}::text, position),
        updated_at = now()
      where page_id = ${pageId}::uuid and id = ${id}::uuid
      returning id, page_id, name, type, position, config`.execute(trx);
    return mapView(res.rows[0]);
  }

  async deleteView(trx: KyselyTransaction, pageId: string, id: string): Promise<void> {
    await sql`delete from base_views where page_id = ${pageId}::uuid and id = ${id}::uuid`.execute(trx);
  }

  // -------------------------------------------------------------------- rows

  async rowCount(pageId: string): Promise<number> {
    const res = await sql<{ n: string }>`
      select count(*)::text as n from base_rows
      where page_id = ${pageId}::uuid and deleted_at is null`.execute(this.db);
    return Number(res.rows[0]?.n ?? 0);
  }

  async queryRows(
    pageId: string,
    where: Frag[],
    order: Frag[],
    limit: number,
    offset: number,
  ): Promise<{ items: RowDto[]; total: number }> {
    const cond = sql`r.page_id = ${pageId}::uuid and r.deleted_at is null${
      where.length ? sql` and ${sql.join(where, sql` and `)}` : sql``
    }`;
    const orderBy = sql`order by ${
      order.length ? sql`${sql.join(order)}, ` : sql``
    }r.position collate "C", r.id`;
    // One scan: the matching rows are computed once and both the page and
    // the total are read from it.
    const res = await sql<any>`
      with matched as materialized (
        select r.* from base_rows r where ${cond}
      )
      select r.id, r.page_id, r.cells, r.position, r.created_at, r.updated_at,
             p.id as rp_id, p.slug_id as rp_slug_id, p.title as rp_title, p.icon as rp_icon,
             (select count(*) from matched)::text as total
      from matched r
      join pages dbp on dbp.id = r.page_id
      left join pages p on p.id = r.boswell_page_id
                       and p.deleted_at is null
                       and p.space_id = dbp.space_id
      ${orderBy}
      limit ${limit} offset ${offset}`.execute(this.db);
    let total = res.rows.length ? Number(res.rows[0].total) : 0;
    if (!res.rows.length && offset > 0) {
      // Past the end: the page is empty, so ask for the total separately.
      const c = await sql<{ n: string }>`select count(*)::text as n from base_rows r where ${cond}`.execute(this.db);
      total = Number(c.rows[0]?.n ?? 0);
    }
    return { items: res.rows.map(mapRow), total };
  }

  /** Rows of one database by id. Alive only unless includeDeleted. */
  async rowsByIds(
    pageId: string,
    ids: string[],
    opts: { includeDeleted?: boolean; trx?: KyselyTransaction; keepOrder?: boolean } = {},
  ): Promise<RowDto[]> {
    if (!ids.length) return [];
    const res = await sql<any>`
      ${ROW_SELECT}
      where r.page_id = ${pageId}::uuid
        and r.id = any(${ids}::uuid[])
        ${opts.includeDeleted ? sql`` : sql`and r.deleted_at is null`}`.execute(dbOrTx(this.db, opts.trx));
    const rows = res.rows.map(mapRow);
    if (!opts.keepOrder) return rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((i) => byId.get(i)).filter((r): r is RowDto => !!r);
  }

  /** The alive row (and its database page id) whose own page is `rowPageId`, if any. */
  async rowForRowPage(rowPageId: string): Promise<{ id: string; pageId: string } | null> {
    const res = await sql<{ id: string; pageId: string }>`
      select id, page_id from base_rows
      where boswell_page_id = ${rowPageId}::uuid and deleted_at is null
      limit 1`.execute(this.db);
    return res.rows[0] ?? null;
  }

  /** Existing rows (alive) among ids, plus their row page link. */
  async aliveRowIds(trx: KyselyTransaction, pageId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const res = await sql<{ id: string }>`
      select id from base_rows
      where page_id = ${pageId}::uuid and deleted_at is null and id = any(${ids}::uuid[])`.execute(trx);
    return new Set(res.rows.map((r) => r.id));
  }

  async lastRowPosition(trx: KyselyTransaction, pageId: string): Promise<string | null> {
    const res = await sql<{ position: string }>`
      select position from base_rows where page_id = ${pageId}::uuid
      order by position collate "C" desc limit 1`.execute(trx);
    return res.rows[0]?.position ?? null;
  }

  async firstRowPosition(trx: KyselyTransaction, pageId: string, excludeId?: string): Promise<string | null> {
    const res = await sql<{ position: string }>`
      select position from base_rows
      where page_id = ${pageId}::uuid ${excludeId ? sql`and id <> ${excludeId}::uuid` : sql``}
      order by position collate "C" asc limit 1`.execute(trx);
    return res.rows[0]?.position ?? null;
  }

  /** Position of a row, and the position of the next row after it. */
  async rowNeighbours(
    trx: KyselyTransaction,
    pageId: string,
    afterRowId: string,
    excludeId?: string,
  ): Promise<{ before: string; after: string | null } | null> {
    const cur = await sql<{ position: string }>`
      select position from base_rows where page_id = ${pageId}::uuid and id = ${afterRowId}::uuid`.execute(trx);
    if (!cur.rows[0]) return null;
    const before = cur.rows[0].position;
    const next = await sql<{ position: string }>`
      select position from base_rows
      where page_id = ${pageId}::uuid and position collate "C" > ${before}::text collate "C"
        ${excludeId ? sql`and id <> ${excludeId}::uuid` : sql``}
      order by position collate "C" asc limit 1`.execute(trx);
    return { before, after: next.rows[0]?.position ?? null };
  }

  async insertRows(
    trx: KyselyTransaction,
    pageId: string,
    workspaceId: string,
    userId: string,
    rows: { cells: CellMap; position: string; boswellPageId?: string | null }[],
  ): Promise<string[]> {
    if (!rows.length) return [];
    const res = await sql<{ id: string }>`
      insert into base_rows (page_id, workspace_id, creator_id, last_updated_by_id, cells, position, boswell_page_id)
      select ${pageId}::uuid, ${workspaceId}::uuid, ${userId}::uuid, ${userId}::uuid,
             c::jsonb, pos, bp::uuid
      from unnest(${rows.map((r) => JSON.stringify(r.cells))}::text[],
                  ${rows.map((r) => r.position)}::text[],
                  ${rows.map((r) => r.boswellPageId ?? null)}::text[]) as t(c, pos, bp)
      returning id`.execute(trx);
    return res.rows.map((r) => r.id);
  }

  /** Apply cell patches (null value removes the key) and row page links. */
  async updateRows(
    trx: KyselyTransaction,
    pageId: string,
    userId: string,
    updates: { id: string; patch: CellMap; boswellPageId?: string | null; setLink: boolean }[],
  ): Promise<void> {
    if (!updates.length) return;
    await sql`
      update base_rows r set
        cells = jsonb_set_many(r.cells, u.patch::jsonb),
        boswell_page_id = case when u.set_link = 'y' then u.bp::uuid else r.boswell_page_id end,
        last_updated_by_id = ${userId}::uuid,
        updated_at = now()
      from unnest(${updates.map((u) => u.id)}::uuid[],
                  ${updates.map((u) => JSON.stringify(u.patch))}::text[],
                  ${updates.map((u) => u.boswellPageId ?? null)}::text[],
                  ${updates.map((u) => (u.setLink ? 'y' : 'n'))}::text[]) as u(id, patch, bp, set_link)
      where r.id = u.id and r.page_id = ${pageId}::uuid and r.deleted_at is null`.execute(trx);
  }

  async setRowDeleted(trx: KyselyTransaction, pageId: string, ids: string[], deleted: boolean): Promise<void> {
    if (!ids.length) return;
    await sql`
      update base_rows set deleted_at = ${deleted ? sql`now()` : sql`null`}, updated_at = now()
      where page_id = ${pageId}::uuid and id = any(${ids}::uuid[])
        and (deleted_at is null) = ${deleted}`.execute(trx);
  }

  async setRowPosition(trx: KyselyTransaction, pageId: string, id: string, position: string): Promise<void> {
    await sql`
      update base_rows set position = ${position}, updated_at = now()
      where page_id = ${pageId}::uuid and id = ${id}::uuid`.execute(trx);
  }

  /** Lock one alive row and return its row page link. */
  async lockRow(
    trx: KyselyTransaction,
    pageId: string,
    id: string,
  ): Promise<{ id: string; cells: CellMap; boswellPageId: string | null } | null> {
    const res = await sql<any>`
      select id, cells, boswell_page_id from base_rows
      where page_id = ${pageId}::uuid and id = ${id}::uuid and deleted_at is null
      for update`.execute(trx);
    return res.rows[0] ?? null;
  }

  async linkRowPage(trx: KyselyTransaction, pageId: string, rowId: string, rowPageId: string): Promise<void> {
    await sql`
      update base_rows set boswell_page_id = ${rowPageId}::uuid, updated_at = now()
      where page_id = ${pageId}::uuid and id = ${rowId}::uuid`.execute(trx);
  }

  /** Which of these pages are already the row page of some other row. */
  async pagesLinkedElsewhere(
    trx: KyselyTransaction,
    pageIds: string[],
  ): Promise<Map<string, string>> {
    if (!pageIds.length) return new Map();
    const res = await sql<{ boswellPageId: string; id: string }>`
      select boswell_page_id, id from base_rows
      where boswell_page_id = any(${pageIds}::uuid[])`.execute(trx);
    return new Map(res.rows.map((r) => [r.boswellPageId, r.id]));
  }

  /** Live pages of this workspace among the ids (cells of type page). */
  async existingPageIds(trx: KyselyTransaction, workspaceId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const res = await sql<{ id: string }>`
      select id from pages
      where workspace_id = ${workspaceId}::uuid and deleted_at is null and id = any(${ids}::uuid[])`.execute(trx);
    return new Set(res.rows.map((r) => r.id));
  }

  // ----------------------------------------------------- conversions and options

  /** Every cell (alive or trashed rows) that holds a value for this column. */
  async cellsOfProperty(
    trx: KyselyTransaction,
    pageId: string,
    propertyId: string,
  ): Promise<{ id: string; value: unknown }[]> {
    const res = await sql<{ id: string; value: unknown }>`
      select id, cells -> ${propertyId}::text as value
      from base_rows
      where page_id = ${pageId}::uuid and (cells -> ${propertyId}::text) is not null`.execute(trx);
    return res.rows;
  }

  /** Write converted cells; a null value removes the key. */
  async writeCells(
    trx: KyselyTransaction,
    pageId: string,
    propertyId: string,
    items: { id: string; value: unknown | null }[],
  ): Promise<void> {
    const CHUNK = 1000;
    for (let i = 0; i < items.length; i += CHUNK) {
      const part = items.slice(i, i + CHUNK);
      await sql`
        update base_rows r set
          cells = case when u.v is null then r.cells - ${propertyId}::text
                       else jsonb_set(r.cells, ARRAY[${propertyId}::text], u.v::jsonb) end
        from unnest(${part.map((p) => p.id)}::uuid[],
                    ${part.map((p) => (p.value === null ? null : JSON.stringify(p.value)))}::text[]) as u(id, v)
        where r.id = u.id and r.page_id = ${pageId}::uuid`.execute(trx);
    }
  }

  /** Cells (live and trashed rows alike) that hold any of the given option ids. */
  async countOptionUse(
    trx: KyselyTransaction,
    pageId: string,
    propertyId: string,
    type: 'select' | 'multiSelect',
    removed: string[],
  ): Promise<number> {
    if (!removed.length) return 0;
    const res =
      type === 'select'
        ? await sql<{ n: string }>`
            select count(*)::text as n from base_rows
            where page_id = ${pageId}::uuid and cells ->> ${propertyId}::text = any(${removed}::text[])`.execute(trx)
        : await sql<{ n: string }>`
            select count(*)::text as n from base_rows b
            where b.page_id = ${pageId}::uuid
              and jsonb_typeof(b.cells -> ${propertyId}::text) = 'array'
              and exists (select 1 from jsonb_array_elements_text(b.cells -> ${propertyId}::text) x
                          where x = any(${removed}::text[]))`.execute(trx);
    return Number(res.rows[0]?.n ?? 0);
  }

  /** Strip option ids that were removed from a select or multiSelect column. */
  async removeOptionIds(
    trx: KyselyTransaction,
    pageId: string,
    propertyId: string,
    type: 'select' | 'multiSelect',
    removed: string[],
  ): Promise<void> {
    if (!removed.length) return;
    if (type === 'select') {
      await sql`
        update base_rows set cells = cells - ${propertyId}::text
        where page_id = ${pageId}::uuid and cells ->> ${propertyId}::text = any(${removed}::text[])`.execute(trx);
      return;
    }
    await sql`
      update base_rows r set cells = case when f.arr is null then r.cells - ${propertyId}::text
                                          else jsonb_set(r.cells, ARRAY[${propertyId}::text], f.arr) end
      from (
        select b.id,
               (select jsonb_agg(e) from jsonb_array_elements(b.cells -> ${propertyId}::text) e
                 where (e #>> '{}') <> all(${removed}::text[])) as arr
        from base_rows b
        where b.page_id = ${pageId}::uuid
          and jsonb_typeof(b.cells -> ${propertyId}::text) = 'array'
          and exists (select 1 from jsonb_array_elements_text(b.cells -> ${propertyId}::text) x
                      where x = any(${removed}::text[]))
      ) f
      where r.id = f.id`.execute(trx);
  }

  // -------------------------------------------------------------------- list

  async listTables(opts: {
    workspaceId: string;
    spaceIds: string[];
    userId: string;
    canAccess: RawBuilder<unknown>;
    query?: string | null;
  }): Promise<any[]> {
    if (!opts.spaceIds.length) return [];
    const res = await sql<any>`
      select pages.id, pages.slug_id, pages.title, pages.icon, pages.space_id,
             pages.parent_page_id, pages.updated_at,
             (select count(*) from base_rows br
               where br.page_id = pages.id and br.deleted_at is null)::int as row_count
      from pages
      where pages.is_base = true and pages.deleted_at is null
        and pages.workspace_id = ${opts.workspaceId}::uuid
        and pages.space_id = any(${opts.spaceIds}::uuid[])
        and ${opts.canAccess}
        ${opts.query ? sql`and strpos(lower(coalesce(pages.title, '')), lower(${opts.query}::text)) > 0` : sql``}
      order by pages.updated_at desc, pages.id
      limit 200`.execute(this.db);
    return res.rows;
  }
}
