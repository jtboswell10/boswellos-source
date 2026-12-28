// BoswellOS AI panel (AGPL-3.0). Database tools for the chat.
//
// Reads run as the person who is chatting, through TablesService, so its own
// permission checks apply (no space, no database). Writes are never done by a
// tool: they become proposals the person approves, and the approval calls the
// same TablesService methods with the same checks again. No tool creates,
// changes or deletes columns, views or whole databases.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { TablesCtx, TablesService } from '../tables/tables.service';
import type { PropertyDto, RowDto, TableInfo } from '../tables/tables.types';
import { ActionRefused, DbRowPreview, PendingAction, ToolRunResult } from './ai.types';
import {
  Property,
  TableError,
  cellToHuman,
  coerceRows,
  describeColumn,
  describeView,
  findColumn,
  findView,
  optionsOf,
  translateSort,
  translateWhere,
} from './tables-translate';

export const DEFAULT_ROWS = 25;
export const MAX_ROWS = 100;
/** Long text cells are cut to this many characters. */
export const CELL_CHARS = 300;
/** One proposal changes at most this many rows. */
export const MAX_PROPOSAL_ROWS = 50;
/** summarize_database reads at most this many matching rows. */
export const SCAN_LIMIT = 50_000;
const SCAN_PAGE = 1000;
const MAX_GROUPS = 50;
const MAX_MEASURES = 4;
/** The database block added to the model's context stays under this many characters. */
export const CONTEXT_CHARS = 6000;

const NO_ACCESS_DB = 'No database with that id exists, or you do not have access to it.';
const NO_ACCESS_SPACE = 'No space with that id exists, or you do not have access to it.';
const TOO_MANY = (n: number) =>
  `A proposal can change at most ${MAX_PROPOSAL_ROWS} rows and this one has ${n}. Tell the person it is too many to do in one go, and suggest filtering the database in the grid to the rows they want, or asking for fewer at a time.`;

const nameProp = {
  type: 'string',
  description: 'Column name exactly as describe_database shows it.',
};
const whereProp = {
  type: 'object',
  description:
    'Filter keyed by column name. {"Status":"Done"} means is; {"Amount":{"gt":100}}; {"Due":{"before":"2026-12-31"}}; {"Tags":{"anyOf":["a","b"]}}; {"Notes":{"isEmpty":true}}; {"Paid":false} for a checkbox. Several keys are ANDed; {"$or":[{"Status":"Open"},{"Status":"Stuck"}]} ORs single tests. Operators: text contains/is/isNot/startsWith/endsWith/notContains/isEmpty/isNotEmpty; number eq/neq/gt/gte/lt/lte; date is/before/after/onOrBefore/onOrAfter; select is/isNot/anyOf/noneOf; multiSelect contains/notContains/anyOf/noneOf; checkbox isChecked/isNotChecked. Overrides the saved view\'s filter.',
};
const whereSame = { type: 'object', description: 'Filter keyed by column name, written exactly as for query_database.' };
const viewProp = { type: 'string', description: 'Name of a saved view whose filter and sort to use.' };
const searchProp = { type: 'string', description: 'Match any text cell or select choice, case-insensitive.' };
const dbIdProp = { type: 'string', description: 'Database id (from list_databases or the current database).' };

export const DB_TOOLS: Anthropic.Tool[] = [
  {
    name: 'list_databases',
    description:
      'List the databases (tables of rows with typed columns) the person can open, with row counts. Optionally within one space or matching a title. Use this to find a database by name.',
    input_schema: {
      type: 'object',
      properties: {
        spaceId: { type: 'string', description: 'Optional space id from list_spaces.' },
        query: { type: 'string', description: 'Words in the database title.' },
      },
    },
  },
  {
    name: 'describe_database',
    description:
      'A database\'s columns (name, type, the choices of select columns, which is the title column), saved views and row count. Call it before querying or proposing changes so you use the exact column and choice names. Skip it if the current database block already lists them.',
    input_schema: { type: 'object', properties: { databaseId: dbIdProp }, required: ['databaseId'] },
  },
  {
    name: 'query_database',
    description:
      'Read rows of a database as objects keyed by column name. Returns total (all matching rows) and only a page of them (default 25, max 100); say "showing X of N" when total is larger. Empty cells are left out and long text is cut. Each row has a rowId to use in proposals. For counts and totals use summarize_database, not this.',
    input_schema: {
      type: 'object',
      properties: {
        databaseId: dbIdProp,
        view: viewProp,
        where: whereProp,
        sort: {
          description:
            '{"column":"Due","direction":"asc"} or a list of up to 3; "createdAt" and "updatedAt" also work. Empty cells sort last.',
          anyOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
        },
        search: searchProp,
        columns: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only return these columns (the title column is always included). Saves space.',
        },
        limit: { type: 'integer', description: `Default ${DEFAULT_ROWS}, max ${MAX_ROWS}.` },
        offset: { type: 'integer', description: 'Skip this many rows, to read the next page.' },
      },
      required: ['databaseId'],
    },
  },
  {
    name: 'summarize_database',
    description:
      'Exact counts, sums, averages, minimums and maximums over ALL rows that match, worked out on the server, optionally grouped by one column. Use it for "how many", "total", "by status", "by month". Group by a select, multiSelect, checkbox, text, number or date column (dates group by month unless by is given). Empty cells form the group "(empty)".',
    input_schema: {
      type: 'object',
      properties: {
        databaseId: dbIdProp,
        groupBy: { ...nameProp, description: 'Column to group by. Leave out for one overall answer.' },
        by: {
          type: 'string',
          enum: ['day', 'month', 'year'],
          description: 'For a date groupBy column: the size of each group. Default month.',
        },
        measures: {
          type: 'array',
          maxItems: MAX_MEASURES,
          description:
            'What to work out per group besides the row count. sum and avg need a number column; min and max work on number and date columns.',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['sum', 'avg', 'min', 'max'] },
              column: nameProp,
            },
            required: ['op', 'column'],
          },
        },
        view: viewProp,
        where: whereSame,
        search: searchProp,
      },
      required: ['databaseId'],
    },
  },
  {
    name: 'propose_add_rows',
    description: `Propose adding rows to a database. Nothing is written until the person clicks Confirm, so afterwards tell them to review it and click Confirm. At most ${MAX_PROPOSAL_ROWS} rows. Each row is an object keyed by column name; values can be plain: dates as "2026-12-31", "yes" for a checkbox, "1,250" for a number, a select choice by its name, a multiSelect as a list of names. Leave out columns that stay empty. A choice that does not exist is refused; you cannot add choices or columns.`,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        databaseId: dbIdProp,
        rows: { type: 'array', items: { type: 'object' }, description: 'One object per new row: {"Name":"Acme","Status":"New"}.' },
      },
      required: ['databaseId', 'rows'],
    },
  },
  {
    name: 'propose_update_rows',
    description: `Propose changing cells in existing rows. Nothing changes until the person clicks Confirm. At most ${MAX_PROPOSAL_ROWS} rows. Get each rowId from query_database first. "set" holds only the columns that change; a value of null clears that cell. The card shows the person each row's before and after.`,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        databaseId: dbIdProp,
        updates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              rowId: { type: 'string' },
              set: { type: 'object', description: '{"Status":"Done","Notes":null}' },
            },
            required: ['rowId', 'set'],
          },
        },
      },
      required: ['databaseId', 'updates'],
    },
  },
  {
    name: 'propose_delete_rows',
    description: `Propose deleting rows. They go to the trash and can be restored; nothing happens until the person clicks Confirm. At most ${MAX_PROPOSAL_ROWS} rows. Get each rowId from query_database first.`,
    input_schema: {
      type: 'object',
      properties: { databaseId: dbIdProp, rowIds: { type: 'array', items: { type: 'string' } } },
      required: ['databaseId', 'rowIds'],
    },
  },
];

export const DB_TOOL_NAMES = new Set(DB_TOOLS.map((t) => t.name));

// ---------------------------------------------------------------- formatting

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "2026-12-06" or "2026-12-06T15:30" as "December 6, 2026" (with the time if there is one). */
export function plainDate(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(raw);
  if (!m) return raw;
  const out = `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  if (m[4] === undefined) return out;
  const h = Number(m[4]);
  return `${out} ${((h + 11) % 12) + 1}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
}

export function cut(s: string, max = CELL_CHARS): string {
  return s.length <= max ? s : `${s.slice(0, max)}... [cut, ${s.length.toLocaleString('en-US')} characters in all]`;
}

function fmtNumber(prop: Property, n: number): string {
  const f = prop.typeOptions?.format;
  if (f === 'currency') return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  if (f === 'percent') return `${n.toLocaleString('en-US', { maximumFractionDigits: 6 })}%`;
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

/** A cell as words for the card ("Yes", "December 6, 2026", the choice name). */
export function plainCell(prop: Property, raw: unknown, max = 120): string {
  if (raw === undefined || raw === null) return '(empty)';
  const h = cellToHuman(prop, raw);
  switch (prop.type) {
    case 'checkbox':
      return h === true ? 'Yes' : 'No';
    case 'number':
      return typeof h === 'number' ? fmtNumber(prop, h) : String(h);
    case 'date': {
      if (typeof h === 'string') return plainDate(h);
      if (h && typeof h === 'object') return `${plainDate((h as any).start)} to ${plainDate((h as any).end)}`;
      return String(h);
    }
    case 'multiSelect':
      return Array.isArray(h) && h.length ? h.join(', ') : '(empty)';
    case 'page':
      return 'a linked page';
    default:
      return typeof h === 'string' ? (h.trim() ? cut(h, max) : '(empty)') : cut(JSON.stringify(h), max);
  }
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const isEmptyCell = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function titleOf(props: PropertyDto[], row: RowDto): string {
  const primary = props.find((p) => p.isPrimary);
  const raw = primary ? row.cells[primary.id] : undefined;
  const t = typeof raw === 'string' ? raw.trim() : '';
  return t ? cut(t, 80) : '(no title)';
}

/** A row as the model sees it: names not ids, empty cells left out, long text cut. */
export function rowForModel(props: PropertyDto[], row: RowDto, only?: Set<string>) {
  const values: Record<string, unknown> = {};
  for (const p of props) {
    if (only && !only.has(p.id)) continue;
    const v = cellToHuman(p, row.cells?.[p.id]);
    if (v === null || v === undefined || isEmptyCell(v)) continue;
    values[p.name] = typeof v === 'string' ? cut(v) : v;
  }
  return {
    rowId: row.id,
    ...(row.rowPage ? { rowPage: { pageId: row.rowPage.id, title: row.rowPage.title ?? '' } } : {}),
    values,
  };
}

// ------------------------------------------------------------------- service

@Injectable()
export class AiTablesService {
  private readonly logger = new Logger('BoswellAiTables');

  constructor(
    private readonly tables: TablesService,
    private readonly spaceRepo: SpaceRepo,
  ) {}

  /** Reads write nothing (no default columns get created). */
  private readCtx(user: User): TablesCtx {
    return { user, workspace: { id: user.workspaceId } as Workspace, canWrite: false };
  }
  private writeCtx(user: User): TablesCtx {
    return { user, workspace: { id: user.workspaceId } as Workspace, canWrite: true };
  }

  async run(name: string, input: any, user: User): Promise<ToolRunResult> {
    try {
      switch (name) {
        case 'list_databases':
          return await this.list(input, user);
        case 'describe_database':
          return await this.describe(input, user);
        case 'query_database':
          return await this.query(input, user);
        case 'summarize_database':
          return await this.summarize(input, user);
        case 'propose_add_rows':
          return await this.proposeAdd(input, user);
        case 'propose_update_rows':
          return await this.proposeUpdate(input, user);
        case 'propose_delete_rows':
          return await this.proposeDelete(input, user);
        default:
          return { content: `Unknown tool ${name}`, isError: true, summary: 'Unknown tool' };
      }
    } catch (err) {
      return this.failure(name, err);
    }
  }

  private failure(name: string, err: unknown): ToolRunResult {
    if (err instanceof TableError) {
      return { content: err.message, isError: true, summary: 'Could not do that' };
    }
    if (err instanceof ForbiddenException) {
      return { content: NO_ACCESS_DB, isError: true, summary: 'No access' };
    }
    if (err instanceof NotFoundException) {
      // Say nothing that tells a missing database from one the person cannot see.
      const m = err.message;
      return { content: m === 'Row not found' || m === 'View not found' ? m : NO_ACCESS_DB, isError: true, summary: 'No access' };
    }
    if (err instanceof BadRequestException || err instanceof ConflictException) {
      const raw = (err.getResponse() as any)?.message ?? err.message;
      const msg = Array.isArray(raw) ? raw.join(', ') : String(raw);
      if (msg === 'This page is not a database') {
        return { content: NO_ACCESS_DB, isError: true, summary: 'Not a database' };
      }
      return { content: msg, isError: true, summary: 'Could not do that' };
    }
    this.logger.warn(`tool ${name} failed: ${(err as Error)?.message}`);
    return { content: 'The tool failed. Try again or answer without it.', isError: true, summary: 'Tool failed' };
  }

  // --------------------------------------------------------------- helpers

  private str(v: unknown, max = 200): string | undefined {
    return typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined;
  }

  private async loadInfo(input: any, user: User): Promise<TableInfo> {
    const id = this.str(input?.databaseId, 100);
    if (!id) throw new TableError('databaseId is required.');
    return this.tables.info(this.readCtx(user), { pageId: id });
  }

  private async spaceOf(spaceId: string, user: User): Promise<{ name: string; slug: string } | null> {
    const s = await this.spaceRepo.findById(spaceId, user.workspaceId).catch(() => null);
    return s ? { name: s.name, slug: s.slug } : null;
  }

  private async linkFor(info: TableInfo, user: User) {
    const space = await this.spaceOf(info.page.spaceId, user);
    return {
      space,
      link: {
        title: info.page.title || 'Untitled database',
        url: `/s/${space?.slug ?? 'unknown'}/p/${info.page.slugId}`,
      },
    };
  }

  private head(info: TableInfo, url: string) {
    return { databaseId: info.page.id, title: info.page.title || 'Untitled database', url };
  }

  // ----------------------------------------------------------------- reads

  private async list(input: any, user: User): Promise<ToolRunResult> {
    const spaceId = this.str(input?.spaceId, 100);
    const query = this.str(input?.query, 200);
    let res;
    try {
      res = await this.tables.list(this.readCtx(user), { ...(spaceId ? { spaceId } : {}), ...(query ? { query } : {}) } as any);
    } catch (err) {
      if (err instanceof ForbiddenException) {
        return { content: NO_ACCESS_SPACE, isError: true, summary: 'No access to that space' };
      }
      throw err;
    }
    const spaces = new Map<string, { name: string; slug: string } | null>();
    const databases = [];
    for (const d of res.items) {
      if (!spaces.has(d.spaceId)) spaces.set(d.spaceId, await this.spaceOf(d.spaceId, user));
      const sp = spaces.get(d.spaceId);
      databases.push({
        databaseId: d.id,
        title: d.title || 'Untitled database',
        space: sp?.name,
        rows: d.rowCount,
        lastChanged: d.updatedAt.slice(0, 10),
        url: `/s/${sp?.slug ?? 'unknown'}/p/${d.slugId}`,
      });
    }
    return {
      content: JSON.stringify({
        databases,
        ...(databases.length >= 200 ? { note: 'Only the 200 most recently changed are listed. Narrow it with a title or a space.' } : {}),
      }),
      summary: `Listed ${databases.length} database${databases.length === 1 ? '' : 's'}`,
    };
  }

  private async describe(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.loadInfo(input, user);
    const { space, link } = await this.linkFor(info, user);
    const columns = info.properties.map((p) => {
      const c: any = describeColumn(p as Property);
      if (Array.isArray(c.options) && c.options.length > 60) {
        c.options = [...c.options.slice(0, 60), `... and ${c.options.length - 60} more`];
      }
      return c;
    });
    return {
      content: JSON.stringify({
        ...this.head(info, link.url),
        space: space?.name,
        rowCount: info.rowCount,
        canEdit: info.canEdit && !info.page.deletedAt,
        ...(info.page.deletedAt ? { inTrash: true } : {}),
        columns,
        views: info.views.map((v) => describeView(info.properties as Property[], v as any)),
      }),
      summary: `Looked at the database "${link.title}"`,
      link,
    };
  }

  private async query(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.loadInfo(input, user);
    const props = info.properties as Property[];
    const viewName = this.str(input?.view, 200);
    const view = viewName ? findView(info.views as any, viewName) : undefined;
    const filter = translateWhere(props, input?.where);
    const sorts = translateSort(props, input?.sort);
    const search = this.str(input?.search, 200);
    const limit = Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(input?.limit) || DEFAULT_ROWS)));
    const offset = Math.max(0, Math.floor(Number(input?.offset) || 0));
    let only: Set<string> | undefined;
    if (Array.isArray(input?.columns) && input.columns.length) {
      only = new Set(input.columns.map((c: unknown) => findColumn(props, String(c)).id));
      for (const p of info.properties) if (p.isPrimary) only.add(p.id);
    }
    const res = await this.tables.rowsQuery(this.readCtx(user), {
      pageId: info.page.id,
      ...(view ? { viewId: view.id } : {}),
      ...(filter ? { filter } : {}),
      ...(sorts ? { sorts } : {}),
      ...(search ? { search } : {}),
      offset,
      limit,
    } as any);
    const { link } = await this.linkFor(info, user);
    const total = res.total;
    const returned = res.items.length;
    const showing =
      returned === 0
        ? 'No rows match.'
        : total > returned
          ? `Showing ${returned.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} rows (rows ${(offset + 1).toLocaleString('en-US')} to ${(offset + returned).toLocaleString('en-US')}). Say that the answer covers only these.`
          : `All ${total.toLocaleString('en-US')} matching rows are here.`;
    return {
      content: JSON.stringify({
        ...this.head(info, link.url),
        total,
        offset,
        returned,
        nextOffset: offset + returned < total ? offset + returned : null,
        showing,
        rows: res.items.map((r) => rowForModel(info.properties, r, only)),
      }),
      summary: `Read "${link.title}": ${returned.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} row${total === 1 ? '' : 's'}`,
      link,
    };
  }

  /** Every matching row, a thousand at a time, so a summary covers all of them. */
  private async scan(ctx: TablesCtx, info: TableInfo, base: Record<string, unknown>): Promise<RowDto[]> {
    const rows: RowDto[] = [];
    let offset = 0;
    for (;;) {
      const res = await this.tables.rowsQuery(ctx, { ...base, pageId: info.page.id, offset, limit: SCAN_PAGE } as any);
      if (res.total > SCAN_LIMIT) {
        throw new TableError(
          `${res.total.toLocaleString('en-US')} rows match, which is more than the ${SCAN_LIMIT.toLocaleString('en-US')} a summary can cover. Add a where filter to narrow it down.`,
        );
      }
      rows.push(...res.items);
      offset += res.items.length;
      if (!res.items.length || offset >= res.total) break;
    }
    return rows;
  }

  private async summarize(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.loadInfo(input, user);
    const props = info.properties as Property[];
    const viewName = this.str(input?.view, 200);
    const view = viewName ? findView(info.views as any, viewName) : undefined;
    const filter = translateWhere(props, input?.where);
    const search = this.str(input?.search, 200);

    const group = input?.groupBy ? findColumn(props, String(input.groupBy)) : undefined;
    if (group?.type === 'page') throw new TableError(`Column "${group.name}" links to pages and cannot be grouped.`);
    const by: 'day' | 'month' | 'year' = ['day', 'month', 'year'].includes(input?.by) ? input.by : 'month';

    const rawMeasures = Array.isArray(input?.measures) ? input.measures : [];
    if (rawMeasures.length > MAX_MEASURES) throw new TableError(`At most ${MAX_MEASURES} measures.`);
    const measures = rawMeasures.map((m: any) => {
      const op = String(m?.op ?? '');
      if (!['sum', 'avg', 'min', 'max'].includes(op)) throw new TableError(`Unknown measure "${op}". Use sum, avg, min or max.`);
      const col = findColumn(props, String(m?.column ?? ''));
      const numeric = col.type === 'number';
      if (!(numeric || ((op === 'min' || op === 'max') && col.type === 'date'))) {
        throw new TableError(
          `Column "${col.name}" (${col.type}) cannot be used for ${op}. sum and avg need a number column; min and max work on number and date columns.`,
        );
      }
      return { op: op as 'sum' | 'avg' | 'min' | 'max', col, label: `${op} of ${col.name}` };
    });

    const rows = await this.scan(this.readCtx(user), info, {
      ...(view ? { viewId: view.id } : {}),
      ...(filter ? { filter } : {}),
      ...(search ? { search } : {}),
    });

    const keysOf = (row: RowDto): string[] => {
      if (!group) return ['All rows'];
      const raw = row.cells[group.id];
      // An empty checkbox is an unchecked one, as the grid shows it.
      if (group.type === 'checkbox') return [raw === true ? 'Checked' : 'Not checked'];
      if (isEmptyCell(raw)) return ['(empty)'];
      switch (group.type) {
        case 'select':
        case 'multiSelect': {
          const ids: string[] = Array.isArray(raw) ? raw : [raw as string];
          const names = ids.map((id) => optionsOf(group).find((o) => o.id === id)?.name ?? String(id));
          return [...new Set(names)];
        }
        case 'date': {
          const start = String((raw as any)?.start ?? '');
          if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return ['(empty)'];
          return [by === 'year' ? start.slice(0, 4) : by === 'month' ? start.slice(0, 7) : start.slice(0, 10)];
        }
        case 'number':
          return [String(raw)];
        default:
          return [typeof raw === 'string' ? raw.trim() || '(empty)' : String(raw)];
      }
    };

    interface Acc { rows: number; sums: number[]; counts: number[]; mins: (number | string | null)[]; maxs: (number | string | null)[] }
    const fresh = (): Acc => ({
      rows: 0,
      sums: measures.map(() => 0),
      counts: measures.map(() => 0),
      mins: measures.map(() => null),
      maxs: measures.map(() => null),
    });
    const add = (acc: Acc, row: RowDto) => {
      acc.rows++;
      measures.forEach((m: any, i: number) => {
        const raw = row.cells[m.col.id];
        if (isEmptyCell(raw)) return;
        const v: number | string = m.col.type === 'date' ? String((raw as any)?.start ?? '') : Number(raw);
        if (v === '' || (typeof v === 'number' && !Number.isFinite(v))) return;
        acc.counts[i]++;
        if (typeof v === 'number') acc.sums[i] += v;
        if (acc.mins[i] === null || v < (acc.mins[i] as any)) acc.mins[i] = v;
        if (acc.maxs[i] === null || v > (acc.maxs[i] as any)) acc.maxs[i] = v;
      });
    };
    const out = (acc: Acc) => {
      const o: Record<string, unknown> = { rows: acc.rows };
      measures.forEach((m: any, i: number) => {
        if (acc.counts[i] === 0) o[m.label] = null;
        else if (m.op === 'sum') o[m.label] = round6(acc.sums[i]);
        else if (m.op === 'avg') o[m.label] = round6(acc.sums[i] / acc.counts[i]);
        else if (m.op === 'min') o[m.label] = acc.mins[i];
        else o[m.label] = acc.maxs[i];
      });
      return o;
    };

    const total = fresh();
    const groups = new Map<string, Acc>();
    for (const row of rows) {
      add(total, row);
      for (const k of keysOf(row)) {
        let g = groups.get(k);
        if (!g) groups.set(k, (g = fresh()));
        add(g, row);
      }
    }
    let ordered = [...groups.entries()];
    if (group?.type === 'date') {
      ordered.sort((a, b) => (a[0] === '(empty)' ? 1 : b[0] === '(empty)' ? -1 : a[0] < b[0] ? -1 : 1));
    } else {
      ordered.sort((a, b) => b[1].rows - a[1].rows || (a[0] < b[0] ? -1 : 1));
    }
    const shown = ordered.slice(0, MAX_GROUPS);
    const hidden = ordered.slice(MAX_GROUPS);
    const emptyValues: Record<string, number> = {};
    for (const m of measures as any[]) {
      const n = rows.filter((r) => isEmptyCell(r.cells[m.col.id])).length;
      if (n) emptyValues[m.col.name] = n;
    }
    const { link } = await this.linkFor(info, user);
    const notes: string[] = [];
    if (group?.type === 'multiSelect') {
      notes.push('A row with several choices is counted once under each, so the group counts can add up to more than the number of rows.');
    }
    if (hidden.length) notes.push(`${hidden.length} more small groups are not listed (${hidden.reduce((a, g) => a + g[1].rows, 0)} rows).`);
    if (Object.keys(emptyValues).length) notes.push('Rows with an empty cell in a measured column are left out of that measure; see emptyValues.');
    return {
      content: JSON.stringify({
        ...this.head(info, link.url),
        basedOnRows: rows.length,
        ...(group ? { groupedBy: group.name + (group.type === 'date' ? ` (by ${by})` : '') } : {}),
        ...(group ? { groups: shown.map(([key, acc]) => ({ group: key, ...out(acc) })) } : {}),
        totals: out(total),
        ...(Object.keys(emptyValues).length ? { emptyValues } : {}),
        ...(notes.length ? { notes } : {}),
      }),
      summary: `Counted "${link.title}": ${rows.length.toLocaleString('en-US')} row${rows.length === 1 ? '' : 's'}${group ? ` by ${group.name}` : ''}`,
      link,
    };
  }

  // --------------------------------------------------------------- proposals

  /** Loads the database for a write proposal and refuses early if the person cannot edit it. */
  private async editableInfo(input: any, user: User): Promise<TableInfo> {
    const info = await this.loadInfo(input, user);
    if (info.page.deletedAt) throw new TableError('This database is in the trash, so it is read-only.');
    if (!info.canEdit) throw new TableError('You can read this database but you are not allowed to edit it.');
    return info;
  }

  private async shell(info: TableInfo, user: User) {
    const { space } = await this.linkFor(info, user);
    return {
      id: randomUUID(),
      status: 'pending' as const,
      databaseId: info.page.id,
      databaseTitle: info.page.title || 'Untitled database',
      databaseSlugId: info.page.slugId,
      spaceSlug: space?.slug ?? 'unknown',
    };
  }

  private proposed(summary: string, action: PendingAction, what: string): ToolRunResult {
    return {
      content: `Shown to the person as a proposal with a Confirm button. Nothing has changed yet; ask them to review it and click Confirm. (${what})`,
      summary,
      action,
    };
  }

  private rowWord = (n: number) => `${n} row${n === 1 ? '' : 's'}`;

  private async proposeAdd(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.editableInfo(input, user);
    const rows = input?.rows;
    if (!Array.isArray(rows) || rows.length === 0) throw new TableError('rows must be a list with at least one row.');
    if (rows.length > MAX_PROPOSAL_ROWS) throw new TableError(TOO_MANY(rows.length));
    const props = info.properties as Property[];
    const labels = rows.map((_: unknown, i: number) => `Row ${i + 1}`);
    rows.forEach((r: any, i: number) => {
      if (r && typeof r === 'object' && !Object.keys(r).length) throw new TableError(`${labels[i]}: it has no values. Nothing to add.`);
    });
    const { cells } = coerceRows(props, rows, labels, { mode: 'create' });
    const previews: DbRowPreview[] = cells.map((c) => {
      const values = props
        .filter((p) => c[p.id] !== undefined)
        .map((p) => ({ column: p.name, value: plainCell(p, c[p.id]) }));
      const title = info.properties.find((p) => p.isPrimary);
      return {
        title: title && typeof c[title.id] === 'string' ? cut(String(c[title.id]), 80) : '(no title)',
        values,
      };
    });
    const n = cells.length;
    const title = info.page.title || 'Untitled database';
    const action: PendingAction = {
      ...(await this.shell(info, user)),
      type: 'add_rows',
      summary: `Add ${this.rowWord(n)} to ${title}`,
      rows: previews,
      cells,
    };
    return this.proposed(`Proposed adding ${this.rowWord(n)} to "${title}"`, action, `${this.rowWord(n)} will be added to ${title}`);
  }

  private async currentRows(info: TableInfo, ids: string[], user: User): Promise<Map<string, RowDto>> {
    const res = await this.tables.rowsGet(this.readCtx(user), { pageId: info.page.id, rowIds: ids });
    return new Map(res.items.map((r) => [r.id, r]));
  }

  private checkIds(raw: unknown, what: string): string[] {
    if (!Array.isArray(raw) || raw.length === 0) throw new TableError(`${what} must be a list with at least one row id.`);
    if (raw.length > MAX_PROPOSAL_ROWS) throw new TableError(TOO_MANY(raw.length));
    const ids = raw.map((x) => String(x ?? '').trim().toLowerCase());
    const bad = ids.find((x) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x));
    if (bad !== undefined) throw new TableError(`"${bad.slice(0, 40)}" is not a row id. Use the rowId values from query_database.`);
    if (new Set(ids).size !== ids.length) throw new TableError('A row id appears twice.');
    return ids;
  }

  private async proposeUpdate(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.editableInfo(input, user);
    const props = info.properties as Property[];
    const raw = input?.updates;
    if (!Array.isArray(raw)) throw new TableError('updates must be a list of {rowId, set}.');
    const ids = this.checkIds(raw.map((u: any) => u?.rowId), 'updates');
    const sets = raw.map((u: any) => u?.set);
    const emptyAt = sets.findIndex((s: any) => !s || typeof s !== 'object' || !Object.keys(s).length);
    if (emptyAt >= 0) throw new TableError(`Row ${ids[emptyAt]}: set is empty. Nothing to change.`);
    const current = await this.currentRows(info, ids, user);
    const missing = ids.find((id) => !current.has(id));
    if (missing) {
      throw new TableError(`Row ${missing} was not found in this database (it may have been deleted). Use query_database to get current row ids.`);
    }
    const { cells } = coerceRows(props, sets, ids.map((id) => `Row ${id}`), { mode: 'update' });

    const updates: { rowId: string; cells: Record<string, unknown>; before: Record<string, unknown> }[] = [];
    const previews: DbRowPreview[] = [];
    ids.forEach((rowId, i) => {
      const row = current.get(rowId)!;
      const patch: Record<string, unknown> = {};
      const before: Record<string, unknown> = {};
      const changes: { column: string; before: string; after: string }[] = [];
      for (const p of props) {
        if (!(p.id in cells[i])) continue;
        const next = cells[i][p.id];
        const prev = row.cells[p.id];
        const same = next === null ? isEmptyCell(prev) : JSON.stringify(next) === JSON.stringify(prev);
        if (same) continue;
        patch[p.id] = next;
        if (prev !== undefined) before[p.id] = prev;
        changes.push({ column: p.name, before: plainCell(p, prev), after: plainCell(p, next) });
      }
      if (!changes.length) return;
      updates.push({ rowId, cells: patch, before });
      previews.push({ rowId, title: titleOf(info.properties, row), changes });
    });
    if (!updates.length) {
      throw new TableError('Those rows already have these values, so there is nothing to change.');
    }
    const n = updates.length;
    const title = info.page.title || 'Untitled database';
    const action: PendingAction = {
      ...(await this.shell(info, user)),
      type: 'update_rows',
      summary: `Change ${this.rowWord(n)} in ${title}`,
      rows: previews,
      updates,
    };
    const skipped = ids.length - n;
    return this.proposed(
      `Proposed changing ${this.rowWord(n)} in "${title}"`,
      action,
      `${this.rowWord(n)} will change${skipped ? `; ${this.rowWord(skipped)} already had these values and are left out` : ''}`,
    );
  }

  private async proposeDelete(input: any, user: User): Promise<ToolRunResult> {
    const info = await this.editableInfo(input, user);
    const ids = this.checkIds(input?.rowIds, 'rowIds');
    const current = await this.currentRows(info, ids, user);
    const missing = ids.find((id) => !current.has(id));
    if (missing) {
      throw new TableError(`Row ${missing} was not found in this database (it may have been deleted). Use query_database to get current row ids.`);
    }
    const n = ids.length;
    const title = info.page.title || 'Untitled database';
    const action: PendingAction = {
      ...(await this.shell(info, user)),
      type: 'delete_rows',
      summary: `Move ${this.rowWord(n)} in ${title} to the trash`,
      rows: ids.map((id) => ({ rowId: id, title: titleOf(info.properties, current.get(id)!) })),
      rowIds: ids,
    };
    return this.proposed(
      `Proposed deleting ${this.rowWord(n)} from "${title}"`,
      action,
      `${this.rowWord(n)} will go to the trash and can be restored`,
    );
  }

  // --------------------------------------------------------------- approval

  /** Runs an approved database proposal as the person. Same checks as the grid. */
  async execute(action: PendingAction, user: User) {
    if (action.type !== 'add_rows' && action.type !== 'update_rows' && action.type !== 'delete_rows') {
      throw new Error('not a database action');
    }
    const ctx = this.writeCtx(user);
    const pageId = action.databaseId;
    const done = (rowIds: string[]) => ({
      pageId,
      slugId: action.databaseSlugId,
      title: action.databaseTitle,
      spaceSlug: action.spaceSlug,
      count: rowIds.length,
      rowIds,
    });
    try {
      if (action.type === 'add_rows') {
        const res = await this.tables.rowsCreate(ctx, { pageId, rows: action.cells.map((cells) => ({ cells })) } as any);
        return done(res.items.map((r) => r.id));
      }
      if (action.type === 'update_rows') {
        const ids = action.updates.map((u) => u.rowId);
        const now = await this.tables.rowsGet(ctx, { pageId, rowIds: ids } as any);
        const byId = new Map(now.items.map((r) => [r.id, r]));
        for (const u of action.updates) {
          const row = byId.get(u.rowId);
          const changed =
            !row ||
            Object.keys(u.cells).some(
              (k) => JSON.stringify(row.cells[k] ?? null) !== JSON.stringify(u.before[k] ?? null),
            );
          if (changed) {
            throw new ActionRefused(
              'Some of these rows were changed or deleted after I proposed this, so nothing was changed. Ask me again and I will use their current values.',
            );
          }
        }
        await this.tables.rowsUpdate(ctx, { pageId, updates: action.updates.map((u) => ({ rowId: u.rowId, cells: u.cells })) } as any);
        return done(ids);
      }
      await this.tables.rowsDelete(ctx, { pageId, rowIds: action.rowIds } as any);
      return done(action.rowIds);
    } catch (err) {
      throw this.refusal(err);
    }
  }

  /** Reverses an approved add (moves the new rows to the trash) or delete (restores them). */
  async undo(action: PendingAction, user: User) {
    if (action.type !== 'add_rows' && action.type !== 'delete_rows') throw new ActionRefused('That cannot be undone from here.');
    const rowIds = action.result?.rowIds ?? [];
    if (!rowIds.length) throw new ActionRefused('There is nothing to undo.');
    const ctx = this.writeCtx(user);
    try {
      if (action.type === 'add_rows') await this.tables.rowsDelete(ctx, { pageId: action.databaseId, rowIds } as any);
      else await this.tables.rowsRestore(ctx, { pageId: action.databaseId, rowIds } as any);
    } catch (err) {
      throw this.refusal(err);
    }
  }

  private refusal(err: unknown): Error {
    if (err instanceof ActionRefused || err instanceof ForbiddenException || err instanceof NotFoundException) return err;
    if (err instanceof BadRequestException || err instanceof ConflictException) {
      const raw = (err.getResponse() as any)?.message ?? err.message;
      return new ActionRefused(Array.isArray(raw) ? raw.join(', ') : String(raw));
    }
    return err as Error;
  }

  // ---------------------------------------------------------------- context

  /**
   * What to tell the model when the chat is opened on a database page, or on
   * a page that is one row of a database. Null for any other page, or when the
   * person cannot read the database. Kept under CONTEXT_CHARS.
   */
  async contextBlock(page: { id: string; isBase?: boolean | null }, user: User): Promise<string | null> {
    const ctx = this.readCtx(user);
    try {
      let info: TableInfo;
      let row: RowDto | null = null;
      if (page.isBase) {
        info = await this.tables.info(ctx, { pageId: page.id });
      } else {
        const found = await this.tables.rowOfPage(ctx, page.id);
        if (!found) return null;
        info = await this.tables.info(ctx, { pageId: found.databaseId });
        row = found.row;
      }
      const { space, link } = await this.linkFor(info, user);
      const columns = info.properties
        .map((p) => {
          let s = `${p.name} (${p.type}${p.isPrimary ? ', title' : ''}`;
          if (p.type === 'select' || p.type === 'multiSelect') {
            const names = optionsOf(p as Property).map((o) => o.name);
            s += `: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''}`;
          }
          return `${s})`;
        })
        .join('; ');
      const views = info.views.map((v) => v.name).join(', ');
      const attrs = `database_id="${esc(info.page.id)}" title="${esc(info.page.title || 'Untitled database')}" space="${esc(space?.name ?? '')}" rows="${info.rowCount}" can_edit="${info.canEdit && !info.page.deletedAt}"`;
      let block: string;
      if (row) {
        const vals = rowForModel(info.properties, row).values;
        block =
          `<current_database_row ${attrs} row_id="${row.id}">\n` +
          `This page is one row of the database "${info.page.title || 'Untitled database'}". Its values: ${JSON.stringify(vals)}\n` +
          `Columns: ${columns}\n</current_database_row>`;
      } else {
        block =
          `<current_database ${attrs}>\nColumns: ${columns}\nViews: ${views}\n` +
          `The rows are not shown here: use query_database and summarize_database to read them. Link: ${link.url}\n</current_database>`;
      }
      return block.length <= CONTEXT_CHARS ? block : `${block.slice(0, CONTEXT_CHARS)}\n[cut]`;
    } catch {
      return null;
    }
  }
}

function esc(s: string) {
  return s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!);
}
