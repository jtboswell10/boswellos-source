// BoswellOS databases (AGPL-3.0).
// Turns a filter, sorts and a search string into SQL fragments for base_rows
// (aliased `r`). Every property id is first checked against the database's own
// live properties, and every id and value reaches SQL as a bound parameter.
import { BadRequestException } from '@nestjs/common';
import { RawBuilder, sql } from 'kysely';
import {
  isDateOnly,
  isSelectLike,
  isTextLike,
  OPERATORS,
  optionsOf,
} from './column-types';
import {
  ColumnType,
  FilterCondition,
  FilterGroup,
  LIMITS,
  PropertyLike,
  SortRule,
} from './tables.types';

type Frag = RawBuilder<unknown>;

// -------------------------------------------------------------- filter checks

const isGroup = (n: any): n is FilterGroup =>
  !!n && typeof n === 'object' && Array.isArray(n.conditions);

function normalizeValue(
  type: ColumnType,
  operator: string,
  value: unknown,
): { ok: boolean; value?: unknown; reason?: string } {
  const none = () => ({ ok: true as const, value: undefined });
  if (operator === 'isEmpty' || operator === 'isNotEmpty' || operator === 'isChecked' || operator === 'isNotChecked') {
    return none();
  }
  const bad = (reason: string) => ({ ok: false as const, reason });
  if (isTextLike(type)) {
    if (typeof value !== 'string' || value === '') return bad('needs a text value');
    if (value.length > 1000) return bad('value is too long');
    return { ok: true, value };
  }
  if (type === 'number') {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) return bad('needs a number');
    return { ok: true, value: n };
  }
  if (type === 'date') {
    if (typeof value !== 'string' || !isDateOnly(value)) return bad('needs a date as YYYY-MM-DD');
    return { ok: true, value };
  }
  if (isSelectLike(type)) {
    if (operator === 'anyOf' || operator === 'noneOf') {
      if (!Array.isArray(value) || value.length > LIMITS.maxFilterListValues) {
        return bad('needs a list of option ids');
      }
      if (!value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 64)) {
        return bad('needs a list of option ids');
      }
      return { ok: true, value };
    }
    if (typeof value !== 'string' || value === '' || value.length > 64) return bad('needs an option id');
    return { ok: true, value };
  }
  return bad('does not take a value');
}

/**
 * Check a filter against the live properties and return a clean copy.
 * Strict mode (a filter sent in a request) throws a 400 naming the problem.
 * Lenient mode (a filter saved earlier in a view) drops conditions that no
 * longer fit, for example one on a column that was deleted since.
 */
export function sanitizeFilter(
  raw: unknown,
  props: PropertyLike[],
  lenient: boolean,
): FilterGroup | null {
  if (raw === null || raw === undefined) return null;
  const byId = new Map(props.map((p) => [p.id, p]));
  let leafCount = 0;

  const fail = (msg: string): never => {
    throw new BadRequestException(`Filter: ${msg}`);
  };

  const walk = (node: any, depth: number): FilterGroup | FilterCondition | null => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      return lenient ? null : fail('each entry must be a condition or a group');
    }
    if (isGroup(node)) {
      if (depth > LIMITS.maxFilterDepth) {
        return lenient ? null : fail(`groups can be nested ${LIMITS.maxFilterDepth} levels deep at most`);
      }
      if (node.op !== 'and' && node.op !== 'or') {
        return lenient ? null : fail('op must be "and" or "or"');
      }
      const conditions: (FilterGroup | FilterCondition)[] = [];
      for (const c of node.conditions) {
        const w = walk(c, depth + 1);
        if (w) conditions.push(w);
      }
      return { op: node.op, conditions };
    }
    if (++leafCount > LIMITS.maxFilterConditions) {
      return lenient ? null : fail(`at most ${LIMITS.maxFilterConditions} conditions are allowed`);
    }
    const prop = typeof node.propertyId === 'string' ? byId.get(node.propertyId) : undefined;
    if (!prop) {
      return lenient ? null : fail('a condition names a column this database does not have');
    }
    if (typeof node.operator !== 'string' || !OPERATORS[prop.type].includes(node.operator)) {
      return lenient
        ? null
        : fail(`"${String(node.operator).slice(0, 30)}" does not work on a ${prop.type} column`);
    }
    const v = normalizeValue(prop.type, node.operator, node.value);
    if (!v.ok) {
      return lenient ? null : fail(`column "${prop.name}" ${node.operator} ${v.reason}`);
    }
    const out: FilterCondition = { propertyId: prop.id, operator: node.operator };
    if (v.value !== undefined) out.value = v.value;
    return out;
  };

  // A lone condition is wrapped; a group is used as is.
  const top = walk(raw, 1);
  if (!top) return null;
  return isGroup(top) ? top : { op: 'and', conditions: [top] };
}

// ------------------------------------------------------------------ filter SQL

const cellJson = (id: string): Frag => sql`(r.cells -> ${id}::text)`;
const cellText = (id: string): Frag => sql`(r.cells ->> ${id}::text)`;
const cellStart = (id: string): Frag => sql`(r.cells #>> ARRAY[${id}::text, 'start'])`;

function inList(values: string[]): Frag {
  return sql`ARRAY[${sql.join(values.map((v) => sql`${v}::text`))}]::text[]`;
}

function conditionSql(c: FilterCondition, prop: PropertyLike): Frag {
  const id = prop.id;
  const v: any = c.value;
  const type = prop.type;

  if (isTextLike(type)) {
    const x = cellText(id);
    const lv = () => sql`lower(${v as string}::text)`;
    switch (c.operator) {
      case 'is':
        return sql`lower(${x}) = ${lv()}`;
      case 'isNot':
        return sql`(${x} is null or lower(${x}) <> ${lv()})`;
      case 'contains':
        return sql`strpos(lower(${x}), ${lv()}) > 0`;
      case 'notContains':
        return sql`(${x} is null or strpos(lower(${x}), ${lv()}) = 0)`;
      case 'startsWith':
        return sql`starts_with(lower(${x}), ${lv()})`;
      case 'endsWith':
        return sql`right(lower(${x}), char_length(${v as string}::text)) = ${lv()}`;
      case 'isEmpty':
        return sql`${x} is null`;
      case 'isNotEmpty':
        return sql`${x} is not null`;
    }
  }

  switch (type) {
    case 'number': {
      const n = sql`base_cell_numeric(r.cells, ${id}::text)`;
      const val = sql`${v as number}::numeric`;
      switch (c.operator) {
        case 'eq':
          return sql`${n} = ${val}`;
        case 'neq':
          return sql`(${n} is null or ${n} <> ${val})`;
        case 'gt':
          return sql`${n} > ${val}`;
        case 'gte':
          return sql`${n} >= ${val}`;
        case 'lt':
          return sql`${n} < ${val}`;
        case 'lte':
          return sql`${n} <= ${val}`;
        case 'isEmpty':
          return sql`${n} is null`;
        case 'isNotEmpty':
          return sql`${n} is not null`;
      }
      break;
    }
    case 'checkbox':
      return c.operator === 'isChecked'
        ? sql`${cellJson(id)} = 'true'::jsonb`
        : sql`${cellJson(id)} is distinct from 'true'::jsonb`;
    case 'date': {
      const d = sql`left(${cellStart(id)}, 10) collate "C"`;
      const val = sql`${v as string}::text`;
      switch (c.operator) {
        case 'is':
          return sql`${d} = ${val}`;
        case 'before':
          return sql`${d} < ${val}`;
        case 'after':
          return sql`${d} > ${val}`;
        case 'onOrBefore':
          return sql`${d} <= ${val}`;
        case 'onOrAfter':
          return sql`${d} >= ${val}`;
        case 'isEmpty':
          return sql`${cellStart(id)} is null`;
        case 'isNotEmpty':
          return sql`${cellStart(id)} is not null`;
      }
      break;
    }
    case 'select': {
      const x = cellText(id);
      switch (c.operator) {
        case 'is':
          return sql`${x} = ${v as string}::text`;
        case 'isNot':
          return sql`(${x} is null or ${x} <> ${v as string}::text)`;
        case 'anyOf':
          return (v as string[]).length ? sql`${x} = any(${inList(v)})` : sql`false`;
        case 'noneOf':
          return (v as string[]).length ? sql`(${x} is null or ${x} <> all(${inList(v)}))` : sql`true`;
        case 'isEmpty':
          return sql`${x} is null`;
        case 'isNotEmpty':
          return sql`${x} is not null`;
      }
      break;
    }
    case 'multiSelect': {
      const x = cellJson(id);
      switch (c.operator) {
        case 'contains':
          return sql`coalesce(${x} @> jsonb_build_array(${v as string}::text), false)`;
        case 'notContains':
          return sql`not coalesce(${x} @> jsonb_build_array(${v as string}::text), false)`;
        case 'anyOf':
          return (v as string[]).length
            ? sql`coalesce(jsonb_exists_any(${x}, ${inList(v)}), false)`
            : sql`false`;
        case 'noneOf':
          return (v as string[]).length
            ? sql`not coalesce(jsonb_exists_any(${x}, ${inList(v)}), false)`
            : sql`true`;
        case 'isEmpty':
          return sql`${x} is null`;
        case 'isNotEmpty':
          return sql`${x} is not null`;
      }
      break;
    }
    case 'page':
      return c.operator === 'isEmpty' ? sql`${cellJson(id)} is null` : sql`${cellJson(id)} is not null`;
  }
  throw new BadRequestException('Filter: unsupported condition');
}

/** SQL for an already sanitized filter, or null when it filters nothing. */
export function buildFilterSql(group: FilterGroup | null, props: PropertyLike[]): Frag | null {
  if (!group) return null;
  const byId = new Map(props.map((p) => [p.id, p]));
  const build = (g: FilterGroup): Frag | null => {
    const parts: Frag[] = [];
    for (const n of g.conditions) {
      if (isGroup(n)) {
        const inner = build(n);
        if (inner) parts.push(inner);
      } else {
        const prop = byId.get((n as FilterCondition).propertyId);
        if (!prop) throw new BadRequestException('Filter: unknown column');
        parts.push(conditionSql(n as FilterCondition, prop));
      }
    }
    if (!parts.length) return null;
    return sql`(${sql.join(parts, g.op === 'or' ? sql` or ` : sql` and `)})`;
  };
  return build(group);
}

// ------------------------------------------------------------------------ sorts

export function sanitizeSorts(
  raw: unknown,
  props: PropertyLike[],
  lenient: boolean,
): SortRule[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) {
    if (lenient) return [];
    throw new BadRequestException('Sorts must be a list');
  }
  if (!lenient && raw.length > LIMITS.maxSorts) {
    throw new BadRequestException(`At most ${LIMITS.maxSorts} sorts are allowed`);
  }
  const ids = new Set<string>(props.map((p) => p.id));
  const out: SortRule[] = [];
  for (const s of raw) {
    const ok =
      s &&
      typeof s === 'object' &&
      typeof s.propertyId === 'string' &&
      (ids.has(s.propertyId) || s.propertyId === 'createdAt' || s.propertyId === 'updatedAt') &&
      (s.direction === 'asc' || s.direction === 'desc');
    if (!ok) {
      if (lenient) continue;
      throw new BadRequestException('Sort: needs a column of this database and direction "asc" or "desc"');
    }
    if (out.some((o) => o.propertyId === s.propertyId)) continue;
    out.push({ propertyId: s.propertyId, direction: s.direction });
  }
  return out.slice(0, LIMITS.maxSorts);
}

/** ORDER BY fragments (empties last), in the order given. */
export function buildOrderBy(sorts: SortRule[], props: PropertyLike[]): Frag[] {
  const byId = new Map(props.map((p) => [p.id, p]));
  const dir = (d: 'asc' | 'desc') => (d === 'desc' ? sql.raw('desc') : sql.raw('asc'));
  return sorts.map((s) => {
    if (s.propertyId === 'createdAt') return sql`r.created_at ${dir(s.direction)}`;
    if (s.propertyId === 'updatedAt') return sql`r.updated_at ${dir(s.direction)}`;
    const prop = byId.get(s.propertyId);
    if (!prop) throw new BadRequestException('Sort: unknown column');
    const id = prop.id;
    let expr: Frag;
    if (isTextLike(prop.type)) {
      expr = sql`lower(${cellText(id)})`;
    } else if (prop.type === 'number') {
      expr = sql`base_cell_numeric(r.cells, ${id}::text)`;
    } else if (prop.type === 'checkbox') {
      expr = sql`case ${cellJson(id)} when 'true'::jsonb then 1 when 'false'::jsonb then 0 end`;
    } else if (prop.type === 'date') {
      expr = sql`(${cellStart(id)}) collate "C"`;
    } else if (isSelectLike(prop.type)) {
      const first = prop.type === 'select' ? cellText(id) : sql`(r.cells -> ${id}::text ->> 0)`;
      const opts = optionsOf(prop.typeOptions);
      expr = opts.length
        ? sql`case ${first} ${sql.join(
            opts.map((o, i) => sql`when ${o.id}::text then ${sql.lit(i)}`),
            sql` `,
          )} end`
        : sql`null`;
    } else {
      expr = sql`(r.cells #>> ARRAY[${id}::text, 'pageId'])`;
    }
    return sql`${expr} ${dir(s.direction)} nulls last`;
  });
}

// ---------------------------------------------------------------------- search

export function normalizeSearch(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') throw new BadRequestException('Search must be text');
  const t = raw.trim();
  if (!t) return null;
  if (t.length > LIMITS.maxSearchLength) {
    throw new BadRequestException(`Search is at most ${LIMITS.maxSearchLength} characters`);
  }
  return t;
}

/** Matches any text-like cell and select option names, case-insensitive. */
export function buildSearchSql(q: string | null, props: PropertyLike[]): Frag | null {
  if (!q) return null;
  const needle = sql`lower(${q}::text)`;
  const parts: Frag[] = [];
  const ql = q.toLowerCase();
  for (const p of props) {
    if (isTextLike(p.type)) {
      parts.push(sql`strpos(lower(${cellText(p.id)}), ${needle}) > 0`);
    } else if (isSelectLike(p.type)) {
      const ids = optionsOf(p.typeOptions)
        .filter((o) => o.name.toLowerCase().includes(ql))
        .map((o) => o.id);
      if (!ids.length) continue;
      parts.push(
        p.type === 'select'
          ? sql`${cellText(p.id)} = any(${inList(ids)})`
          : sql`coalesce(jsonb_exists_any(${cellJson(p.id)}, ${inList(ids)}), false)`,
      );
    }
  }
  if (!parts.length) return sql`false`;
  const perColumn = sql`(${sql.join(parts, sql` or `)})`;
  // Cheap pre-filter: the lowered row text must contain the lowered term. Only
  // sound when the term has no character that JSON text escapes (quote,
  // backslash, control characters); otherwise skip it. The per-column test
  // stays, so a hit on a key or on another column's id never counts.
  // eslint-disable-next-line no-control-regex
  if (/["\\\u0000-\u001f]/.test(q)) return perColumn;
  return sql`(strpos(lower(r.cells::text), ${needle}) > 0 and ${perColumn})`;
}
