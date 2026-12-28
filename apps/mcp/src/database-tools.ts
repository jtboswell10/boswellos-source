// BoswellOS databases: MCP tools (AGPL-3.0). Thin wrappers over the /tables API
// (docs/boswell/tables-contract.md). Agents speak in column and option NAMES;
// src/tables.ts translates to ids and back. There is deliberately no tool that
// deletes a column, a view or a database, and row deletes are soft.
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { DocmostClient, DocmostError } from './docmost.js';
import { wrap } from './result.js';
import {
  COLUMN_TYPES,
  NUMBER_FORMATS,
  OPTION_COLORS,
  Property,
  Row,
  TableError,
  TableInfo,
  buildColumn,
  buildColumns,
  chunkBySize,
  coerceRows,
  describeColumn,
  describeView,
  findColumn,
  findView,
  humanizeServerMessage,
  rowToHuman,
  translateSort,
  translateWhere,
  typeOptionsWithNewOptions,
} from './tables.js';

const id = z.string().min(1);
const MAX_ROWS_PER_CALL = 5000;
const DELETE_BATCH = 500;

const columnSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(COLUMN_TYPES),
  options: z
    .array(
      z.union([
        z.string().min(1),
        z.object({ name: z.string().min(1), color: z.enum(OPTION_COLORS).optional() }),
      ]),
    )
    .optional()
    .describe('select / multiSelect only: the choices, by name'),
  format: z.enum(NUMBER_FORMATS).optional().describe('number only'),
  include_time: z.boolean().optional().describe('date only: also store a time'),
  primary: z
    .boolean()
    .optional()
    .describe('make this the title column (text only). If none is marked, a text column called "Name" is used, or one is added.'),
});

function shapeDatabase(info: TableInfo) {
  return {
    id: info.page.id,
    slug_id: info.page.slugId,
    title: info.page.title ?? '',
    icon: info.page.icon ?? null,
    space_id: info.page.spaceId,
    parent_page_id: info.page.parentPageId,
    row_count: info.rowCount,
    can_edit: info.canEdit,
    in_trash: !!info.page.deletedAt,
    columns: info.properties.map(describeColumn),
    views: info.views.map((v) => describeView(info.properties, v)),
  };
}

export function registerDatabaseTools(server: McpServer, api: DocmostClient) {
  const loadDb = (database_id: string) =>
    api.post<TableInfo>('/tables/info', { pageId: database_id });

  const loadEditable = async (database_id: string) => {
    const info = await loadDb(database_id);
    if (info.page.deletedAt) throw new TableError('This database is in the trash, so it is read-only.');
    if (info.canEdit === false)
      throw new TableError('This bot can read this database but is not allowed to edit it.');
    return info;
  };

  /** Posts batch after batch. A failure says how far it got and names columns, not ids. */
  async function postBatches<T>(
    path: string,
    pageId: string,
    props: Property[],
    items: T[],
    key: string,
    batchSize?: number,
  ): Promise<Row[]> {
    const batches = batchSize
      ? Array.from({ length: Math.ceil(items.length / batchSize) }, (_, i) =>
          items.slice(i * batchSize, (i + 1) * batchSize),
        )
      : chunkBySize(items);
    const done: Row[] = [];
    let start = 0;
    for (const batch of batches) {
      try {
        const res = await api.post<{ items?: Row[] }>(path, { pageId, [key]: batch });
        done.push(...(res?.items ?? []));
      } catch (err) {
        if (err instanceof DocmostError) {
          const progress = start
            ? ` The first ${start} of ${items.length} were already saved; the rest were not.`
            : '';
          throw new TableError(
            `Docmost refused items ${start + 1}-${start + batch.length} of ${items.length}: ` +
              `${humanizeServerMessage(err.message, props)}.${progress}` +
              (done.length && key === 'rows'
                ? ` Rows already added: ${done.map((r) => r.id).join(', ')}.`
                : ''),
          );
        }
        throw err;
      }
      start += batch.length;
    }
    return done;
  }

  const optionHint = 'Check the spelling, or pass create_options: true to add it as a new option.';

  server.registerTool(
    'database_list',
    {
      title: 'List databases',
      description:
        'List the databases (typed tables of rows and columns) this bot can read, optionally within one space or matching a title. ' +
        'Use a database instead of a page when the information is many records that share the same fields (contacts, tasks, inventory, trackers) ' +
        'and will be filtered, sorted or counted; use a page for prose, notes and documents.',
      inputSchema: z.object({
        space_id: z.string().uuid().optional().describe('Limit to one space'),
        query: z.string().max(200).optional().describe('Text to match in the title'),
      }),
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ space_id, query }) => {
      const res = await api.post<any>('/tables/list', {
        ...(space_id ? { spaceId: space_id } : {}),
        ...(query ? { query } : {}),
      });
      return (res.items ?? []).map((d: any) => ({
        id: d.id,
        slug_id: d.slugId,
        title: d.title ?? '',
        icon: d.icon ?? null,
        space_id: d.spaceId,
        parent_page_id: d.parentPageId ?? null,
        row_count: d.rowCount,
        updated_at: d.updatedAt,
      }));
    }),
  );

  server.registerTool(
    'database_get',
    {
      title: 'Describe a database',
      description:
        'Read a database\'s structure: title, columns (name, type, the choices of select columns, which column is the title), saved views and row count. ' +
        'Call this before querying or writing so you use the exact column names.',
      inputSchema: z.object({ database_id: id.describe('Database id (uuid) or slug id') }),
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ database_id }) => shapeDatabase(await loadDb(database_id))),
  );

  server.registerTool(
    'database_query',
    {
      title: 'Query database rows',
      description:
        'Read rows from a database as objects keyed by column name, with human values (select choices by name, dates as YYYY-MM-DD or {start,end}, numbers, true/false, page links as {pageId}). ' +
        'Each row has its row_id and its row_page if it has one. Returns total (after filter and search) so you can page with offset. ' +
        'where: {"Status": "Done"} means is; {"Amount": {"gt": 100}}, {"Due": {"before": "2026-12-31"}}, {"Tags": {"anyOf": ["a","b"]}}, {"Notes": {"isEmpty": true}}, {"Done": true}. ' +
        'Several keys are ANDed; {"$or": [{"Status": "Open"}, {"Status": "Stuck"}]} ORs single tests. ' +
        'Operators: text/url/email/phone: is, isNot, contains, notContains, startsWith, endsWith, isEmpty, isNotEmpty. number: eq, neq, gt, gte, lt, lte, isEmpty, isNotEmpty. ' +
        'checkbox: isChecked, isNotChecked. date: is, before, after, onOrBefore, onOrAfter, isEmpty, isNotEmpty. select: is, isNot, anyOf, noneOf, isEmpty, isNotEmpty. ' +
        'multiSelect: contains, notContains, anyOf, noneOf, isEmpty, isNotEmpty. page: isEmpty, isNotEmpty. ' +
        'A where or sort you pass overrides the saved view\'s.',
      inputSchema: z.object({
        database_id: id,
        view: z.string().optional().describe('Name of a saved view whose filter and sort to use'),
        where: z.record(z.string(), z.unknown()).optional().describe('Filter keyed by column name'),
        sort: z
          .union([
            z.object({ column: z.string(), direction: z.enum(['asc', 'desc']).optional() }),
            z.array(z.object({ column: z.string(), direction: z.enum(['asc', 'desc']).optional() })).max(3),
          ])
          .optional()
          .describe('Column name and asc/desc; "createdAt" and "updatedAt" also work. Empty cells sort last.'),
        search: z.string().max(200).optional().describe('Match any text cell or select choice, case-insensitive'),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50, max 500'),
        offset: z.number().int().min(0).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ database_id, view, where, sort, search, limit, offset }) => {
      const info = await loadDb(database_id);
      const props = info.properties;
      const viewObj = view ? findView(info.views, view) : undefined;
      const filter = translateWhere(props, where);
      const sorts = translateSort(props, sort);
      const lim = limit ?? 50;
      const off = offset ?? 0;
      const res = await api.post<{ items: Row[]; total: number; offset?: number; limit?: number }>(
        '/tables/rows/query',
        {
          pageId: info.page.id,
          ...(viewObj ? { viewId: viewObj.id } : {}),
          ...(filter ? { filter } : {}),
          ...(sorts ? { sorts } : {}),
          ...(search ? { search } : {}),
          offset: off,
          limit: lim,
        },
      );
      const items = res.items ?? [];
      const total = res.total ?? items.length;
      return {
        database_id: info.page.id,
        title: info.page.title ?? '',
        total,
        offset: off,
        returned: items.length,
        next_offset: off + items.length < total ? off + items.length : null,
        rows: items.map((r) => rowToHuman(props, r)),
      };
    }),
  );

  server.registerTool(
    'database_add_rows',
    {
      title: 'Add rows to a database',
      description:
        'Add rows. Each row is an object keyed by column name; values can be friendly: dates as "2026-12-31" (or {"start","end"}), "yes"/"true" for a checkbox, "1,250" for a number, a select choice by its name, a multiSelect as a list of names, a page link as a page id. ' +
        'Leave out columns you do not want to fill. An unknown column name or choice is an error that lists the valid ones; with create_options: true, unknown choices are added to the column first. ' +
        'Nothing is written unless every row is valid. Large lists are sent in batches. Returns the new row_ids (use database_row_page to give a row its own page).',
      inputSchema: z.object({
        database_id: id,
        rows: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_ROWS_PER_CALL),
        create_options: z.boolean().optional().describe('Add unknown select choices instead of failing'),
      }),
    },
    wrap(async ({ database_id, rows, create_options }) => {
      let info = await loadEditable(database_id);
      const labels = rows.map((_, i) => `Row ${i + 1}`);
      const check = coerceRows(info.properties, rows, labels, {
        mode: 'create',
        allowNewOptions: !!create_options,
        optionHint,
      });

      const created: Record<string, string[]> = {};
      if (check.missing.size) {
        for (const { prop, names } of check.missing.values()) {
          await api.post('/tables/properties/update', {
            pageId: info.page.id,
            propertyId: prop.id,
            typeOptions: typeOptionsWithNewOptions(prop, names),
          });
          created[prop.name] = names;
        }
        info = await loadEditable(database_id);
      }
      const final = coerceRows(info.properties, rows, labels, { mode: 'create', optionHint });
      const payload = final.cells.map((cells) => ({ cells }));
      const added = await postBatches('/tables/rows/create', info.page.id, info.properties, payload, 'rows');
      return {
        database_id: info.page.id,
        added: added.length,
        row_ids: added.map((r) => r.id),
        ...(Object.keys(created).length ? { created_options: created } : {}),
        undo: 'database_delete_rows with these row_ids (soft delete)',
      };
    }),
  );

  server.registerTool(
    'database_update_rows',
    {
      title: 'Change rows in a database',
      description:
        'Change cells in existing rows. Each entry is {row_id, set: {column name: value}}; only the columns in set change. A value of null clears that cell. ' +
        'Values and errors work like database_add_rows (friendly values; unknown column or choice lists the valid ones; create_options: true adds unknown choices). Nothing is written unless every entry is valid.',
      inputSchema: z.object({
        database_id: id,
        updates: z
          .array(z.object({ row_id: id, set: z.record(z.string(), z.unknown()) }))
          .min(1)
          .max(MAX_ROWS_PER_CALL),
        create_options: z.boolean().optional().describe('Add unknown select choices instead of failing'),
      }),
    },
    wrap(async ({ database_id, updates, create_options }) => {
      let info = await loadEditable(database_id);
      const labels = updates.map((u) => `Row ${u.row_id}`);
      const sets = updates.map((u) => u.set);
      const empty = updates.findIndex((u) => !Object.keys(u.set).length);
      if (empty >= 0) throw new TableError(`${labels[empty]}: set is empty. Nothing to change.`);
      const check = coerceRows(info.properties, sets, labels, {
        mode: 'update',
        allowNewOptions: !!create_options,
        optionHint,
      });
      const created: Record<string, string[]> = {};
      if (check.missing.size) {
        for (const { prop, names } of check.missing.values()) {
          await api.post('/tables/properties/update', {
            pageId: info.page.id,
            propertyId: prop.id,
            typeOptions: typeOptionsWithNewOptions(prop, names),
          });
          created[prop.name] = names;
        }
        info = await loadEditable(database_id);
      }
      const final = coerceRows(info.properties, sets, labels, { mode: 'update', optionHint });
      const payload = updates.map((u, i) => ({ rowId: u.row_id, cells: final.cells[i] }));
      const done = await postBatches('/tables/rows/update', info.page.id, info.properties, payload, 'updates');
      return {
        database_id: info.page.id,
        updated: done.length || payload.length,
        row_ids: updates.map((u) => u.row_id),
        ...(Object.keys(created).length ? { created_options: created } : {}),
      };
    }),
  );

  server.registerTool(
    'database_delete_rows',
    {
      title: 'Delete rows (soft)',
      description:
        'Delete rows by row_id. This is a soft delete: the rows (and their pages) are kept out of sight and can be brought back with database_restore_rows. Bots cannot delete permanently.',
      inputSchema: z.object({
        database_id: id,
        row_ids: z.array(id).min(1).max(MAX_ROWS_PER_CALL),
      }),
    },
    wrap(async ({ database_id, row_ids }) => {
      const info = await loadEditable(database_id);
      for (let i = 0; i < row_ids.length; i += DELETE_BATCH) {
        try {
          await api.post('/tables/rows/delete', {
            pageId: info.page.id,
            rowIds: row_ids.slice(i, i + DELETE_BATCH),
          });
        } catch (err) {
          if (err instanceof DocmostError && i > 0)
            throw new TableError(`${err.message}. The first ${i} of ${row_ids.length} rows were already deleted.`);
          throw err;
        }
      }
      return {
        database_id: info.page.id,
        deleted: row_ids.length,
        row_ids,
        undo: 'database_restore_rows with these row_ids',
      };
    }),
  );

  server.registerTool(
    'database_restore_rows',
    {
      title: 'Restore deleted rows',
      description: 'Bring back rows that database_delete_rows removed, by row_id.',
      inputSchema: z.object({
        database_id: id,
        row_ids: z.array(id).min(1).max(MAX_ROWS_PER_CALL),
      }),
    },
    wrap(async ({ database_id, row_ids }) => {
      const info = await loadEditable(database_id);
      const restored: Row[] = [];
      for (let i = 0; i < row_ids.length; i += DELETE_BATCH) {
        const res = await api.post<{ items?: Row[] }>('/tables/rows/restore', {
          pageId: info.page.id,
          rowIds: row_ids.slice(i, i + DELETE_BATCH),
        });
        restored.push(...(res?.items ?? []));
      }
      return {
        database_id: info.page.id,
        restored: restored.length,
        rows: restored.map((r) => rowToHuman(info.properties, r)),
      };
    }),
  );

  server.registerTool(
    'database_create',
    {
      title: 'Create a database',
      description:
        'Create a new database (a typed table) in a space, at the top or under a parent page. Use one instead of a page when you will keep many records that share the same fields. ' +
        'Columns are given by name and type (' + COLUMN_TYPES.join(', ') + '); select and multiSelect columns list their choices by name. ' +
        'There is always one title column (text): mark one with primary: true, or name a text column "Name", or one is added. Returns the structure, like database_get.',
      inputSchema: z.object({
        space_id: z.string().uuid(),
        parent_page_id: id.optional(),
        title: z.string().min(1).max(500),
        icon: z.string().max(32).optional(),
        columns: z.array(columnSchema).max(60).optional(),
      }),
    },
    wrap(async ({ space_id, parent_page_id, title, icon, columns }) => {
      const wire = columns ? buildColumns(columns) : undefined;
      const info = await api.post<TableInfo>('/tables/create', {
        spaceId: space_id,
        title,
        ...(parent_page_id ? { parentPageId: parent_page_id } : {}),
        ...(icon ? { icon } : {}),
        ...(wire ? { properties: wire } : {}),
      });
      return {
        ...shapeDatabase(info),
        undo: 'there is no database delete for bots; ask a person to trash the page if it was a mistake',
      };
    }),
  );

  server.registerTool(
    'database_add_column',
    {
      title: 'Add a column',
      description:
        'Add a column to a database. Give a name and a type; select and multiSelect take their choices by name. Existing rows stay empty in the new column. ' +
        'Bots cannot delete or change columns, so choose the name and type with care.',
      inputSchema: z.object({
        database_id: id,
        column: columnSchema,
        after_column: z.string().optional().describe('Put it after this existing column'),
      }),
    },
    wrap(async ({ database_id, column, after_column }) => {
      const info = await loadEditable(database_id);
      const wire = buildColumn({ ...column, primary: false });
      const after = after_column ? findColumn(info.properties, after_column) : undefined;
      let created: Property;
      try {
        created = await api.post<Property>('/tables/properties/create', {
          pageId: info.page.id,
          name: wire.name,
          type: wire.type,
          ...(wire.typeOptions ? { typeOptions: wire.typeOptions } : {}),
          ...(after ? { afterPropertyId: after.id } : {}),
        });
      } catch (err) {
        if (err instanceof DocmostError)
          throw new TableError(humanizeServerMessage(err.message, info.properties));
        throw err;
      }
      return {
        database_id: info.page.id,
        column: describeColumn({ ...created, isPrimary: !!created.isPrimary }),
        columns_now: [...info.properties.map((p) => p.name), created.name],
      };
    }),
  );

  server.registerTool(
    'database_row_page',
    {
      title: 'Get or make a row\'s page',
      description:
        'Every row can have its own page for longer notes. This makes that page if the row has none (a child of the database, titled from the row\'s title cell) or returns the existing one. ' +
        'Then use get_page and update_page with the returned page id to read or write its content.',
      inputSchema: z.object({ database_id: id, row_id: id }),
    },
    wrap(async ({ database_id, row_id }) => {
      const info = await loadEditable(database_id);
      const row = await api.post<Row>('/tables/rows/page', { pageId: info.page.id, rowId: row_id });
      if (!row?.rowPage) throw new TableError('Docmost did not return a page for that row.');
      return {
        database_id: info.page.id,
        row_id: row.id,
        page_id: row.rowPage.id,
        slug_id: row.rowPage.slugId,
        title: row.rowPage.title ?? '',
        next: 'get_page / update_page with this page_id to read or write the content',
      };
    }),
  );
}
