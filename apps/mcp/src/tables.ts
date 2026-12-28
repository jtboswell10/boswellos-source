// BoswellOS databases (AGPL-3.0).
// Pure translation between what an AI agent says (column NAMES, option NAMES,
// friendly values) and what the databases API stores (property ids, option ids,
// typed cell values). No I/O here. See docs/boswell/tables-contract.md.
//
// Every column type has one entry in `TYPES`; adding a type later (person,
// files, relation...) means adding one entry.

export const COLUMN_TYPES = [
  'text',
  'number',
  'checkbox',
  'date',
  'select',
  'multiSelect',
  'url',
  'email',
  'phone',
  'page',
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export const OPTION_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
] as const;

export const NUMBER_FORMATS = ['plain', 'comma', 'currency', 'percent'] as const;

/** Largest batches we send. The contract allows 1000 rows and 1 MiB per body. */
export const BATCH_MAX_ITEMS = 500;
export const BATCH_MAX_BYTES = 700_000;
export const MAX_FILTER_CONDITIONS = 30;
export const MAX_SORTS = 3;

export class TableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TableError';
  }
}

// ---------- wire shapes (from the contract) ----------

export interface SelectOption {
  id: string;
  name: string;
  color?: string;
}

export interface Property {
  id: string;
  pageId?: string;
  name: string;
  type: string;
  position?: string;
  isPrimary: boolean;
  typeOptions?: any;
}

export interface FilterCondition {
  propertyId: string;
  operator: string;
  value?: unknown;
}
export interface FilterGroup {
  op: 'and' | 'or';
  conditions: (FilterCondition | FilterGroup)[];
}
export interface SortRule {
  propertyId: string;
  direction: 'asc' | 'desc';
}

export interface View {
  id: string;
  name: string;
  type?: string;
  config?: {
    filter?: FilterGroup | null;
    sorts?: SortRule[];
    hidden?: string[];
    order?: string[];
    groupBy?: string;
  };
}

export interface Row {
  id: string;
  pageId?: string;
  cells: Record<string, any>;
  position?: string;
  rowPage?: { id: string; slugId: string; title: string | null; icon?: string | null } | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TableInfo {
  page: {
    id: string;
    slugId: string;
    title: string | null;
    icon?: string | null;
    spaceId: string;
    parentPageId: string | null;
    deletedAt: string | null;
  };
  properties: Property[];
  views: View[];
  rowCount: number;
  canEdit: boolean;
}

// ---------- small helpers ----------

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const quoteList = (names: string[]) => names.map((n) => `"${n}"`).join(', ');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const show = (v: unknown) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));

export const optionsOf = (prop: Property): SelectOption[] => prop.typeOptions?.options ?? [];

export function columnNames(props: Property[]): string[] {
  return props.map((p) => p.name);
}

export function findColumn(props: Property[], name: string): Property {
  const want = norm(String(name));
  const hit = props.find((p) => norm(p.name) === want);
  if (hit) return hit;
  throw new TableError(
    `Unknown column "${name}". Columns in this database: ${quoteList(columnNames(props))}.`,
  );
}

export function findOption(prop: Property, name: string): SelectOption | undefined {
  const want = norm(name);
  const opts = optionsOf(prop);
  return opts.find((o) => norm(o.name) === want) ?? opts.find((o) => o.id === name.trim());
}

function optionError(prop: Property, name: string, hint = ''): TableError {
  const names = optionsOf(prop).map((o) => o.name);
  return new TableError(
    `unknown option "${name}". ${
      names.length ? `Valid options: ${quoteList(names)}.` : 'This column has no options yet.'
    }${hint ? ' ' + hint : ''}`,
  );
}

// ---------- values: dates, numbers, booleans ----------

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Returns the cleaned date string, or null when it is not a real date. */
export function cleanDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = DATE_RE.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d)
    return null;
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return raw.trim().replace(' ', 'T');
}

const dateHelp = 'Use YYYY-MM-DD (or YYYY-MM-DDTHH:MM for a time), or {"start": ..., "end": ...} for a range.';

export function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const YES = new Set(['yes', 'y', 'true', 't', '1', 'checked', 'on', 'x', 'done']);
const NO = new Set(['no', 'n', 'false', 'f', '0', 'unchecked', 'off']);

export function parseBool(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (raw === 1) return true;
  if (raw === 0) return false;
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (YES.has(s)) return true;
  if (NO.has(s)) return false;
  return null;
}

function isEmptyInput(raw: unknown): boolean {
  return (
    raw === null ||
    raw === undefined ||
    (typeof raw === 'string' && raw.trim() === '') ||
    (Array.isArray(raw) && raw.length === 0)
  );
}

// ---------- the type registry ----------

export interface CoerceCtx {
  /** Unknown select options are recorded in `missing` instead of failing. */
  allowNewOptions?: boolean;
  missing?: Map<string, { prop: Property; names: string[] }>;
  /** Appended to unknown-option errors. */
  optionHint?: string;
}

const PENDING = '\u0000pending-option';

interface TypeHandler {
  toHuman(prop: Property, value: any): unknown;
  /** Friendly value to cell value. Throws TableError with just the reason. */
  fromHuman(prop: Property, raw: unknown, ctx: CoerceCtx): unknown;
  operators: readonly string[];
  /** Operator used when the filter is given as a bare value. */
  shorthand(raw: unknown): string;
  /** Operand for a filter condition. */
  operand(prop: Property, op: string, raw: unknown, ctx: CoerceCtx): unknown;
}

const NO_VALUE_OPS = new Set(['isEmpty', 'isNotEmpty', 'isChecked', 'isNotChecked']);
const FLIP: Record<string, string> = {
  isEmpty: 'isNotEmpty',
  isNotEmpty: 'isEmpty',
  isChecked: 'isNotChecked',
  isNotChecked: 'isChecked',
};

const textOps = [
  'is',
  'isNot',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'isEmpty',
  'isNotEmpty',
] as const;

function asText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  throw new TableError(`expected text, got ${show(raw)}.`);
}

const textLike = (validate?: (s: string) => void): TypeHandler => ({
  toHuman: (_p, v) => v,
  fromHuman: (_p, raw) => {
    const s = asText(raw).trim();
    validate?.(s);
    return s;
  },
  operators: textOps,
  shorthand: (raw) => (raw === null ? 'isEmpty' : 'is'),
  operand: (_p, _op, raw) => asText(raw),
});

function pageIdOf(raw: unknown): string {
  const v = isPlainObject(raw) ? (raw.pageId ?? raw.page_id ?? raw.id) : raw;
  if (typeof v === 'string' && UUID.test(v.trim())) return v.trim();
  throw new TableError(
    `expected a page id (uuid) or {"pageId": uuid}, got ${show(raw)}. Slug ids are not accepted here; use the page's id.`,
  );
}

function selectIds(prop: Property, raw: unknown, ctx: CoerceCtx, multi: boolean): string[] {
  let names: string[];
  if (Array.isArray(raw)) names = raw.map((x) => asText(x).trim()).filter(Boolean);
  else {
    const s = asText(raw).trim();
    // A whole-string match wins, so option names that contain commas still work.
    names = findOption(prop, s) || !multi ? [s] : s.split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (!multi && names.length !== 1) throw new TableError(`pick exactly one option, got ${show(raw)}.`);
  const ids: string[] = [];
  for (const name of names) {
    const opt = findOption(prop, name);
    if (opt) {
      if (!ids.includes(opt.id)) ids.push(opt.id);
      continue;
    }
    if (ctx.allowNewOptions && ctx.missing) {
      const entry = ctx.missing.get(prop.id) ?? { prop, names: [] };
      if (!entry.names.some((n) => norm(n) === norm(name))) entry.names.push(name);
      ctx.missing.set(prop.id, entry);
      ids.push(PENDING);
      continue;
    }
    throw optionError(prop, name, ctx.optionHint);
  }
  return ids;
}

const optName = (prop: Property, id: string) => optionsOf(prop).find((o) => o.id === id)?.name ?? id;

export const TYPES: Record<ColumnType, TypeHandler> = {
  text: textLike(),
  url: textLike(),
  phone: textLike(),
  email: textLike((s) => {
    if (!/^[^\s@]+@[^\s@]+$/.test(s)) throw new TableError(`${show(s)} is not an email address.`);
  }),
  number: {
    toHuman: (_p, v) => v,
    fromHuman: (_p, raw) => {
      const n = parseNumber(raw);
      if (n === null)
        throw new TableError(
          `${show(raw)} is not a number. Send a plain number such as 1250.5 (no units or percent signs).`,
        );
      return n;
    },
    operators: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty'],
    shorthand: (raw) => (raw === null ? 'isEmpty' : 'eq'),
    operand: (_p, _op, raw) => {
      const n = parseNumber(raw);
      if (n === null) throw new TableError(`${show(raw)} is not a number.`);
      return n;
    },
  },
  checkbox: {
    toHuman: (_p, v) => v === true,
    fromHuman: (_p, raw) => {
      const b = parseBool(raw);
      if (b === null) throw new TableError(`${show(raw)} is not yes/no. Use true or false.`);
      return b;
    },
    operators: ['isChecked', 'isNotChecked'],
    shorthand: (raw) => {
      const b = parseBool(raw);
      if (b === null) throw new TableError(`${show(raw)} is not yes/no. Use true or false.`);
      return b ? 'isChecked' : 'isNotChecked';
    },
    operand: () => undefined,
  },
  date: {
    toHuman: (_p, v) => {
      if (!isPlainObject(v)) return v;
      return v.end ? { start: v.start, end: v.end } : v.start;
    },
    fromHuman: (_p, raw) => {
      if (isPlainObject(raw)) {
        const start = cleanDate(raw.start);
        if (!start) throw new TableError(`"start" ${show(raw.start)} is not a date. ${dateHelp}`);
        if (raw.end === undefined || raw.end === null || raw.end === '') return { start };
        const end = cleanDate(raw.end);
        if (!end) throw new TableError(`"end" ${show(raw.end)} is not a date. ${dateHelp}`);
        if (end.slice(0, 10) < start.slice(0, 10))
          throw new TableError(`the end ${show(end)} is before the start ${show(start)}.`);
        return { start, end };
      }
      const start = cleanDate(raw);
      if (!start) throw new TableError(`${show(raw)} is not a date. ${dateHelp}`);
      return { start };
    },
    operators: ['is', 'before', 'after', 'onOrBefore', 'onOrAfter', 'isEmpty', 'isNotEmpty'],
    shorthand: (raw) => (raw === null ? 'isEmpty' : 'is'),
    operand: (_p, _op, raw) => {
      const v = isPlainObject(raw) ? raw.start : raw;
      const d = cleanDate(v);
      if (!d) throw new TableError(`${show(raw)} is not a date. Use YYYY-MM-DD.`);
      return d.slice(0, 10);
    },
  },
  select: {
    toHuman: (p, v) => (typeof v === 'string' ? optName(p, v) : v),
    fromHuman: (p, raw, ctx) => selectIds(p, raw, ctx, false)[0],
    operators: ['is', 'isNot', 'anyOf', 'noneOf', 'isEmpty', 'isNotEmpty'],
    shorthand: (raw) => (raw === null ? 'isEmpty' : Array.isArray(raw) ? 'anyOf' : 'is'),
    operand: (p, op, raw, ctx) => {
      const ids = selectIds(p, raw, ctx, true);
      return op === 'anyOf' || op === 'noneOf' ? ids : ids[0];
    },
  },
  multiSelect: {
    toHuman: (p, v) => (Array.isArray(v) ? v.map((id) => optName(p, id)) : v),
    fromHuman: (p, raw, ctx) => selectIds(p, raw, ctx, true),
    operators: ['contains', 'notContains', 'anyOf', 'noneOf', 'isEmpty', 'isNotEmpty'],
    shorthand: (raw) => (raw === null ? 'isEmpty' : Array.isArray(raw) ? 'anyOf' : 'contains'),
    operand: (p, op, raw, ctx) => {
      const ids = selectIds(p, raw, ctx, true);
      return op === 'anyOf' || op === 'noneOf' ? ids : ids[0];
    },
  },
  page: {
    toHuman: (_p, v) => (isPlainObject(v) && v.pageId ? { pageId: v.pageId } : v),
    fromHuman: (_p, raw) => ({ pageId: pageIdOf(raw) }),
    operators: ['isEmpty', 'isNotEmpty'],
    shorthand: (raw) => {
      if (raw === null) return 'isEmpty';
      throw new TableError('page columns can only be filtered with isEmpty or isNotEmpty.');
    },
    operand: () => undefined,
  },
};

function handlerFor(prop: Property): TypeHandler {
  const h = (TYPES as Record<string, TypeHandler | undefined>)[prop.type];
  if (!h)
    throw new TableError(
      `Column "${prop.name}" has type "${prop.type}", which this connector cannot read or write yet.`,
    );
  return h;
}

// ---------- cells and rows, both directions ----------

export function cellToHuman(prop: Property, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const h = (TYPES as Record<string, TypeHandler | undefined>)[prop.type];
  return h ? h.toHuman(prop, value) : value;
}

export interface HumanRow {
  row_id: string;
  row_page: { id: string; slug_id: string; title: string } | null;
  values: Record<string, unknown>;
}

export function rowToHuman(props: Property[], row: Row): HumanRow {
  const values: Record<string, unknown> = {};
  for (const p of props) values[p.name] = cellToHuman(p, row.cells?.[p.id]);
  return {
    row_id: row.id,
    row_page: row.rowPage
      ? { id: row.rowPage.id, slug_id: row.rowPage.slugId, title: row.rowPage.title ?? '' }
      : null,
    values,
  };
}

/** One friendly value to its cell value. null means "clear this cell". */
export function coerceCell(prop: Property, raw: unknown, ctx: CoerceCtx = {}): unknown {
  if (isEmptyInput(raw)) return null;
  const h = handlerFor(prop);
  try {
    return h.fromHuman(prop, raw, ctx);
  } catch (err) {
    if (err instanceof TableError)
      throw new TableError(`Column "${prop.name}" (${prop.type}): ${err.message}`);
    throw err;
  }
}

export interface CoerceOptions {
  /** create: empty values are left out. update: empty values clear the cell (null). */
  mode: 'create' | 'update';
  allowNewOptions?: boolean;
  optionHint?: string;
}

export interface CoerceResult {
  cells: Record<string, unknown>[];
  /** Select options that do not exist yet, by property id. Only with allowNewOptions. */
  missing: Map<string, { prop: Property; names: string[] }>;
}

const MAX_REPORTED_ERRORS = 10;

/**
 * Translate many rows of {column name: friendly value}. Every problem is
 * collected and reported together so the agent can fix them in one go.
 * `labels[i]` names row i in error messages.
 */
export function coerceRows(
  props: Property[],
  rows: Record<string, unknown>[],
  labels: string[],
  opts: CoerceOptions,
): CoerceResult {
  const missing: CoerceResult['missing'] = new Map();
  const ctx: CoerceCtx = {
    allowNewOptions: opts.allowNewOptions,
    missing,
    optionHint: opts.optionHint,
  };
  const errors: string[] = [];
  const cells: Record<string, unknown>[] = [];

  rows.forEach((row, i) => {
    const out: Record<string, unknown> = {};
    if (!isPlainObject(row)) {
      errors.push(`${labels[i]}: expected an object of {column name: value}.`);
      cells.push(out);
      return;
    }
    for (const [name, raw] of Object.entries(row)) {
      try {
        const prop = findColumn(props, name);
        if (prop.id in out)
          throw new TableError(`Column "${prop.name}" appears twice in the same row.`);
        const v = coerceCell(prop, raw, ctx);
        if (v === null) {
          if (opts.mode === 'update') out[prop.id] = null;
        } else out[prop.id] = v;
      } catch (err) {
        if (!(err instanceof TableError)) throw err;
        errors.push(`${labels[i]}: ${err.message}`);
      }
    }
    cells.push(out);
  });

  if (errors.length) {
    const shown = errors.slice(0, MAX_REPORTED_ERRORS);
    const more = errors.length - shown.length;
    throw new TableError(
      `Nothing was written. ${errors.length} problem${errors.length === 1 ? '' : 's'}:\n` +
        shown.join('\n') +
        (more > 0 ? `\n...and ${more} more.` : ''),
    );
  }
  return { cells, missing };
}

/** The `typeOptions` to send to /tables/properties/update to add options by name. */
export function typeOptionsWithNewOptions(prop: Property, names: string[]) {
  const existing = optionsOf(prop);
  const added = names.map((name, i) => ({
    name,
    color: OPTION_COLORS[(existing.length + i) % OPTION_COLORS.length],
  }));
  return { ...(prop.typeOptions ?? {}), options: [...existing, ...added] };
}

// ---------- filters and sorts, both directions ----------

const NUMBER_ALIASES: Record<string, string> = {
  '=': 'eq',
  '==': 'eq',
  '!=': 'neq',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};

function resolveOperator(prop: Property, h: TypeHandler, given: string): string {
  const key = NUMBER_ALIASES[given] ?? given;
  const hit = h.operators.find((o) => o.toLowerCase() === key.trim().toLowerCase());
  if (hit) return hit;
  throw new TableError(
    `Column "${prop.name}" (${prop.type}) cannot be filtered with "${given}". Operators for ${prop.type}: ${h.operators.join(', ')}.`,
  );
}

function conditionsFor(props: Property[], colName: string, spec: unknown, ctx: CoerceCtx): FilterCondition[] {
  const prop = findColumn(props, colName);
  const h = handlerFor(prop);
  const one = (opGiven: string | null, raw: unknown): FilterCondition => {
    let op = opGiven === null ? h.shorthand(raw) : resolveOperator(prop, h, opGiven);
    if (NO_VALUE_OPS.has(op)) {
      // Only an explicit operator flips ({"isEmpty": false}). A bare false was
      // already turned into the right operator by shorthand().
      if (opGiven !== null && raw === false) op = FLIP[op];
      return { propertyId: prop.id, operator: op };
    }
    if (raw === null || raw === undefined)
      throw new TableError(
        `Column "${prop.name}": operator ${op} needs a value (use isEmpty to look for empty cells).`,
      );
    try {
      return { propertyId: prop.id, operator: op, value: h.operand(prop, op, raw, ctx) };
    } catch (err) {
      if (err instanceof TableError)
        throw new TableError(`Column "${prop.name}" (${prop.type}): ${err.message}`);
      throw err;
    }
  };
  if (isPlainObject(spec)) {
    const entries = Object.entries(spec);
    if (!entries.length) throw new TableError(`Column "${prop.name}": empty filter.`);
    return entries.map(([op, raw]) => one(op, raw));
  }
  return [one(null, spec)];
}

/**
 * `where` is {column: value} for "is", or {column: {operator: value}}.
 * Several columns or operators are ANDed. `$or` takes a list of single-column
 * filters. Returns the contract's FilterGroup, or null for no filter.
 */
export function translateWhere(props: Property[], where: unknown): FilterGroup | null {
  if (where === undefined || where === null) return null;
  if (!isPlainObject(where)) throw new TableError('where must be an object like {"Status": "Done"}.');
  const ctx: CoerceCtx = {};
  const conditions: (FilterCondition | FilterGroup)[] = [];
  for (const [key, spec] of Object.entries(where)) {
    if (key === '$or') {
      if (!Array.isArray(spec) || !spec.length)
        throw new TableError('$or must be a list of filters, like [{"Status": "Open"}, {"Status": "Stuck"}].');
      const alts: FilterCondition[] = [];
      for (const alt of spec) {
        if (!isPlainObject(alt)) throw new TableError('Each $or entry must be an object.');
        const inner = Object.entries(alt).flatMap(([k, s]) => conditionsFor(props, k, s, ctx));
        if (inner.length !== 1)
          throw new TableError('Each $or entry must test exactly one column with one operator.');
        alts.push(inner[0]);
      }
      conditions.push(alts.length === 1 ? alts[0] : { op: 'or', conditions: alts });
    } else conditions.push(...conditionsFor(props, key, spec, ctx));
  }
  if (!conditions.length) return null;
  if (conditions.length > MAX_FILTER_CONDITIONS)
    throw new TableError(`Too many filter conditions (${conditions.length}, max ${MAX_FILTER_CONDITIONS}).`);
  return { op: 'and', conditions };
}

export interface SortInput {
  column: string;
  direction?: string;
}

const BUILTIN_SORTS: Record<string, string> = {
  createdat: 'createdAt',
  created_at: 'createdAt',
  updatedat: 'updatedAt',
  updated_at: 'updatedAt',
};

export function translateSort(props: Property[], sort: SortInput | SortInput[] | undefined): SortRule[] | undefined {
  if (sort === undefined || sort === null) return undefined;
  const list = Array.isArray(sort) ? sort : [sort];
  if (!list.length) return undefined;
  if (list.length > MAX_SORTS) throw new TableError(`At most ${MAX_SORTS} sort columns.`);
  return list.map((s) => {
    const dir = (s.direction ?? 'asc').toString().toLowerCase();
    if (dir !== 'asc' && dir !== 'desc')
      throw new TableError(`Sort direction must be "asc" or "desc", got ${show(s.direction)}.`);
    const prop = props.find((p) => norm(p.name) === norm(String(s.column)));
    if (prop) return { propertyId: prop.id, direction: dir };
    const builtin = BUILTIN_SORTS[norm(String(s.column))];
    if (builtin) return { propertyId: builtin as any, direction: dir };
    throw new TableError(
      `Unknown sort column "${s.column}". Columns: ${quoteList(columnNames(props))}, or "createdAt" / "updatedAt".`,
    );
  });
}

export function findView(views: View[], name: string): View {
  const hit = views.find((v) => norm(v.name) === norm(name));
  if (hit) return hit;
  throw new TableError(`Unknown view "${name}". Views: ${quoteList(views.map((v) => v.name))}.`);
}

function humanOperand(prop: Property | undefined, v: unknown): unknown {
  if (!prop) return v;
  if (prop.type === 'select' || prop.type === 'multiSelect')
    return Array.isArray(v) ? v.map((id) => optName(prop, id)) : typeof v === 'string' ? optName(prop, v) : v;
  return v;
}

export function describeFilter(props: Property[], g: FilterGroup | null | undefined): unknown {
  if (!g) return null;
  const byId = new Map(props.map((p) => [p.id, p]));
  const walk = (node: FilterCondition | FilterGroup): unknown => {
    if ('conditions' in node) return { op: node.op, conditions: node.conditions.map(walk) };
    const prop = byId.get(node.propertyId);
    return {
      column: prop?.name ?? node.propertyId,
      operator: node.operator,
      ...(node.value !== undefined ? { value: humanOperand(prop, node.value) } : {}),
    };
  };
  return walk(g);
}

export function describeSorts(props: Property[], sorts: SortRule[] | undefined) {
  const byId = new Map(props.map((p) => [p.id, p.name]));
  return (sorts ?? []).map((s) => ({ column: byId.get(s.propertyId) ?? s.propertyId, direction: s.direction }));
}

// ---------- describing a database ----------

export function describeColumn(p: Property) {
  const base: Record<string, unknown> = { name: p.name, type: p.type, is_title: !!p.isPrimary };
  if (p.type === 'select' || p.type === 'multiSelect')
    base.options = optionsOf(p).map((o) => o.name);
  if (p.type === 'number' && p.typeOptions?.format) base.format = p.typeOptions.format;
  if (p.type === 'date') base.include_time = !!p.typeOptions?.includeTime;
  return base;
}

export function describeView(props: Property[], v: View) {
  const hidden = (v.config?.hidden ?? [])
    .map((id) => props.find((p) => p.id === id)?.name)
    .filter(Boolean);
  const groupedBy = v.type === 'board' ? props.find((p) => p.id === v.config?.groupBy)?.name : undefined;
  return {
    name: v.name,
    ...(v.type === 'board' ? { type: 'board', ...(groupedBy ? { grouped_by: groupedBy } : {}) } : {}),
    filter: describeFilter(props, v.config?.filter),
    sort: describeSorts(props, v.config?.sorts),
    ...(hidden.length ? { hidden_columns: hidden } : {}),
  };
}

// ---------- building columns (database_create, database_add_column) ----------

export interface ColumnInput {
  name: string;
  type: string;
  options?: (string | { name: string; color?: string })[];
  format?: string;
  include_time?: boolean;
  primary?: boolean;
}

export interface WireColumn {
  name: string;
  type: ColumnType;
  typeOptions?: Record<string, unknown>;
  isPrimary?: boolean;
}

export function normalizeType(raw: string): ColumnType {
  const key = raw.trim().replace(/[\s_-]+/g, '').toLowerCase();
  const hit = COLUMN_TYPES.find((t) => t.toLowerCase() === key);
  if (hit) return hit;
  throw new TableError(`Unknown column type "${raw}". Types: ${COLUMN_TYPES.join(', ')}.`);
}

export function buildColumn(c: ColumnInput): WireColumn {
  const name = String(c.name ?? '').trim();
  if (!name) throw new TableError('Every column needs a name.');
  const type = normalizeType(c.type);
  const label = `Column "${name}"`;
  const out: WireColumn = { name, type };

  if (type === 'select' || type === 'multiSelect') {
    const seen = new Set<string>();
    const options = (c.options ?? []).map((o, i) => {
      const n = (typeof o === 'string' ? o : o?.name ?? '').trim();
      if (!n) throw new TableError(`${label}: option ${i + 1} has no name.`);
      if (seen.has(norm(n))) throw new TableError(`${label}: option "${n}" is listed twice.`);
      seen.add(norm(n));
      const color = typeof o === 'string' ? undefined : o.color;
      if (color && !(OPTION_COLORS as readonly string[]).includes(color))
        throw new TableError(`${label}: color "${color}" is not allowed. Colors: ${OPTION_COLORS.join(', ')}.`);
      return { name: n, color: color ?? OPTION_COLORS[i % OPTION_COLORS.length] };
    });
    out.typeOptions = { options };
  } else if (c.options && c.options.length) {
    throw new TableError(`${label}: options only apply to select and multiSelect columns.`);
  }

  if (type === 'number') {
    if (c.format !== undefined) {
      if (!(NUMBER_FORMATS as readonly string[]).includes(c.format))
        throw new TableError(`${label}: format must be one of ${NUMBER_FORMATS.join(', ')}.`);
      out.typeOptions = { format: c.format };
    }
  } else if (c.format !== undefined) throw new TableError(`${label}: format only applies to number columns.`);

  if (type === 'date') {
    if (c.include_time !== undefined) out.typeOptions = { includeTime: !!c.include_time };
  } else if (c.include_time !== undefined)
    throw new TableError(`${label}: include_time only applies to date columns.`);

  if (c.primary) {
    if (type !== 'text') throw new TableError(`${label}: the title column must be type text.`);
    out.isPrimary = true;
  }
  return out;
}

/** Validates a column list for database_create. Returns the wire columns. */
export function buildColumns(cols: ColumnInput[]): WireColumn[] {
  const built = cols.map(buildColumn);
  const names = new Set<string>();
  for (const c of built) {
    if (names.has(norm(c.name))) throw new TableError(`Column "${c.name}" is listed twice.`);
    names.add(norm(c.name));
  }
  const primaries = built.filter((c) => c.isPrimary);
  if (primaries.length > 1) throw new TableError('Only one column can be the title column (primary).');
  if (!primaries.length) {
    // A text column called "Name" is the natural title column; otherwise the
    // server adds its own "Name" column.
    const nameCol = built.find((c) => c.type === 'text' && norm(c.name) === 'name');
    if (nameCol) nameCol.isPrimary = true;
    else if (built.some((c) => norm(c.name) === 'name'))
      throw new TableError(
        'A column called "Name" exists but is not text. Rename it, or make a text column the title column (primary: true).',
      );
  }
  return built;
}

// ---------- batching ----------

export function chunkBySize<T>(
  items: T[],
  opts: { maxItems?: number; maxBytes?: number } = {},
): T[][] {
  const maxItems = opts.maxItems ?? BATCH_MAX_ITEMS;
  const maxBytes = opts.maxBytes ?? BATCH_MAX_BYTES;
  const batches: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  items.forEach((item, i) => {
    const n = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (n > maxBytes)
      throw new TableError(`Item ${i + 1} is too large to send (${n} bytes, limit ${maxBytes}). Shorten its values.`);
    if (cur.length && (cur.length >= maxItems || size + n > maxBytes)) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(item);
    size += n;
  });
  if (cur.length) batches.push(cur);
  return batches;
}

/** Replaces raw property ids in a server error message with column names. */
export function humanizeServerMessage(msg: string, props: Property[]): string {
  let out = msg;
  for (const p of [...props].sort((a, b) => b.id.length - a.id.length)) {
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])${p.id}(?![A-Za-z0-9])`, 'g'), `"${p.name}"`);
  }
  return out;
}
