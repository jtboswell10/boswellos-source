// BoswellOS databases (AGPL-3.0).
// One registry keyed by column type: type option rules, cell validation,
// text conversion and the filter operators each type allows. Later phases add
// person, files, relation and so on by adding an entry here.
import { randomInt } from 'crypto';
import {
  ColumnType,
  COLUMN_TYPES,
  LIMITS,
  NUMBER_FORMATS,
  OPTION_COLORS,
  OptionColor,
  PROPERTY_ID_RE,
  PropertyLike,
  SelectOption,
  TypeOptions,
} from './tables.types';

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newShortId(taken?: Set<string>): string {
  for (;;) {
    let id = '';
    for (let i = 0; i < 8; i++) id += ID_CHARS[randomInt(ID_CHARS.length)];
    if (!taken || !taken.has(id)) {
      taken?.add(id);
      return id;
    }
  }
}

export function isColumnType(value: unknown): value is ColumnType {
  return typeof value === 'string' && (COLUMN_TYPES as readonly string[]).includes(value);
}

// Loose on purpose: the project builds without strictNullChecks, where
// discriminated unions on a boolean do not narrow.
export interface Result<T> {
  ok: boolean;
  value?: T;
  reason?: string;
}
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (reason: string): Result<never> => ({ ok: false, reason });

// ---------------------------------------------------------------- operators

const TEXT_OPS = [
  'is',
  'isNot',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'isEmpty',
  'isNotEmpty',
];
const EMPTY_OPS = ['isEmpty', 'isNotEmpty'];

export const OPERATORS: Record<ColumnType, string[]> = {
  text: TEXT_OPS,
  url: TEXT_OPS,
  email: TEXT_OPS,
  phone: TEXT_OPS,
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', ...EMPTY_OPS],
  checkbox: ['isChecked', 'isNotChecked'],
  date: ['is', 'before', 'after', 'onOrBefore', 'onOrAfter', ...EMPTY_OPS],
  select: ['is', 'isNot', 'anyOf', 'noneOf', ...EMPTY_OPS],
  multiSelect: ['contains', 'notContains', 'anyOf', 'noneOf', ...EMPTY_OPS],
  page: EMPTY_OPS,
};

export const TEXT_LIKE: ColumnType[] = ['text', 'url', 'email', 'phone'];
export const isTextLike = (t: ColumnType) => TEXT_LIKE.includes(t);
export const isSelectLike = (t: ColumnType) => t === 'select' || t === 'multiSelect';

// ------------------------------------------------------------- type options

export function optionsOf(opts: TypeOptions | null | undefined): SelectOption[] {
  return Array.isArray(opts?.options) ? (opts!.options as SelectOption[]) : [];
}

function normalizeSelectOptions(raw: unknown): Result<TypeOptions> {
  if (raw === undefined || raw === null) return ok({ options: [] });
  if (!Array.isArray(raw)) return fail('options must be a list');
  if (raw.length > LIMITS.maxOptions) {
    return fail(`at most ${LIMITS.maxOptions} options are allowed`);
  }
  const taken = new Set<string>();
  for (const o of raw) {
    if (o && typeof o === 'object' && typeof (o as any).id === 'string') {
      taken.add((o as any).id);
    }
  }
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const out: SelectOption[] = [];
  for (let i = 0; i < raw.length; i++) {
    const o = raw[i];
    if (!o || typeof o !== 'object' || Array.isArray(o)) {
      return fail(`option ${i + 1} must be an object`);
    }
    const name = typeof (o as any).name === 'string' ? (o as any).name.trim() : '';
    if (!name) return fail(`option ${i + 1} needs a name`);
    if (name.length > LIMITS.maxNameLength) {
      return fail(`option names are at most ${LIMITS.maxNameLength} characters`);
    }
    const key = name.toLowerCase();
    if (seenNames.has(key)) return fail(`option name "${name}" is used twice`);
    seenNames.add(key);

    let id = (o as any).id;
    if (id === undefined || id === null || id === '') {
      id = newShortId(taken);
    } else if (typeof id !== 'string' || !PROPERTY_ID_RE.test(id)) {
      return fail(`option "${name}" has an invalid id`);
    }
    if (seenIds.has(id)) return fail(`option id "${id}" is used twice`);
    seenIds.add(id);

    let color = (o as any).color;
    if (color === undefined || color === null) {
      color = OPTION_COLORS[i % OPTION_COLORS.length];
    } else if (!(OPTION_COLORS as readonly string[]).includes(color)) {
      return fail(`option "${name}" has an unknown color`);
    }
    out.push({ id, name, color: color as OptionColor });
  }
  return ok({ options: out });
}

/** Check and complete the type options for a column of the given type. */
export function normalizeTypeOptions(
  type: ColumnType,
  raw: unknown,
): Result<TypeOptions> {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    return fail('typeOptions must be an object');
  }
  const o = (raw ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'number': {
      const format = o.format ?? 'plain';
      if (!(NUMBER_FORMATS as readonly string[]).includes(format as string)) {
        return fail('number format must be plain, comma, currency or percent');
      }
      return ok({ format });
    }
    case 'date': {
      const includeTime = o.includeTime ?? false;
      if (typeof includeTime !== 'boolean') return fail('includeTime must be true or false');
      return ok({ includeTime });
    }
    case 'select':
    case 'multiSelect':
      return normalizeSelectOptions(o.options);
    default:
      return ok({});
  }
}

// ------------------------------------------------------------------- dates

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?$/;

function realDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

export function isDateOnly(s: string): boolean {
  const m = DATE_RE.exec(s);
  return !!m && realDay(+m[1], +m[2], +m[3]);
}

export function isDateOrDateTime(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  if (isDateOnly(s)) return true;
  const m = DATETIME_RE.exec(s);
  if (!m) return false;
  if (!realDay(+m[1], +m[2], +m[3])) return false;
  if (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59)) return false;
  return !Number.isNaN(Date.parse(s));
}

// ------------------------------------------------------------- cell checks

const URL_MAX = 2000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+().\-\s#*]{3,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check one cell value against its column. `null` and an empty string clear the
 * cell: the result is `{ ok: true, value: null }`. Everything stored is
 * normalised (an empty cell is never stored).
 */
export function validateCell(prop: PropertyLike, raw: unknown): Result<unknown | null> {
  if (prop.readOnly) return fail('this column cannot be edited here');
  if (raw === null || raw === undefined) return ok(null);
  switch (prop.type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone': {
      if (typeof raw !== 'string') return fail('expected text');
      if (raw === '') return ok(null);
      const max = prop.type === 'text' ? LIMITS.maxTextLength : prop.type === 'url' ? URL_MAX : 320;
      if (raw.length > max) return fail(`too long (at most ${max} characters)`);
      if (prop.type === 'url') {
        const t = raw.trim();
        if (!t || /\s/.test(t)) return fail('not a valid web address');
        return ok(t);
      }
      if (prop.type === 'email') {
        const t = raw.trim();
        return EMAIL_RE.test(t) ? ok(t) : fail('not a valid email address');
      }
      if (prop.type === 'phone') {
        const t = raw.trim();
        return PHONE_RE.test(t) ? ok(t) : fail('not a valid phone number');
      }
      return ok(raw);
    }
    case 'number':
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return fail('expected a number');
      return ok(raw);
    case 'checkbox':
      if (typeof raw !== 'boolean') return fail('expected true or false');
      return ok(raw);
    case 'date': {
      const v = typeof raw === 'string' ? { start: raw } : raw;
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        return fail('expected { start, end? } with YYYY-MM-DD or an ISO datetime');
      }
      const { start, end, ...rest } = v as Record<string, unknown>;
      if (Object.keys(rest).length) return fail('a date only has start and end');
      if (!isDateOrDateTime(start)) return fail('start must be YYYY-MM-DD or an ISO datetime');
      if (end === undefined || end === null) return ok({ start });
      if (!isDateOrDateTime(end)) return fail('end must be YYYY-MM-DD or an ISO datetime');
      if (Date.parse(end) < Date.parse(start)) return fail('end is before start');
      return ok({ start, end });
    }
    case 'select': {
      if (typeof raw !== 'string') return fail('expected an option id');
      if (raw === '') return ok(null);
      return optionsOf(prop.typeOptions).some((o) => o.id === raw)
        ? ok(raw)
        : fail(`"${raw}" is not an option of this column`);
    }
    case 'multiSelect': {
      if (!Array.isArray(raw)) return fail('expected a list of option ids');
      if (raw.length === 0) return ok(null);
      if (raw.length > LIMITS.maxOptions) return fail('too many options chosen');
      const ids = new Set(optionsOf(prop.typeOptions).map((o) => o.id));
      const out: string[] = [];
      for (const v of raw) {
        if (typeof v !== 'string' || !ids.has(v)) {
          return fail(`"${String(v).slice(0, 40)}" is not an option of this column`);
        }
        if (!out.includes(v)) out.push(v);
      }
      return ok(out);
    }
    case 'page': {
      const id = typeof raw === 'string' ? raw : (raw as any)?.pageId;
      if (typeof id !== 'string' || !UUID_RE.test(id)) return fail('expected { pageId } with a page uuid');
      if (typeof raw === 'object' && Object.keys(raw as object).some((k) => k !== 'pageId')) {
        return fail('a page cell only has pageId');
      }
      return ok({ pageId: id.toLowerCase() });
    }
    default:
      return fail('unsupported column type');
  }
}

// ------------------------------------------------------------ text bridges

/** Plain text for a stored value, or null if it has no text form. */
export function valueToText(type: ColumnType, value: unknown, typeOptions: TypeOptions): string | null {
  if (value === null || value === undefined) return null;
  switch (type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return typeof value === 'string' ? value : null;
    case 'number':
      return typeof value === 'number' ? String(value) : null;
    case 'checkbox':
      return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null;
    case 'date': {
      const v = value as { start?: string; end?: string };
      if (!v || typeof v.start !== 'string') return null;
      return v.end ? `${v.start} - ${v.end}` : v.start;
    }
    case 'select': {
      const o = optionsOf(typeOptions).find((x) => x.id === value);
      return o ? o.name : null;
    }
    case 'multiSelect': {
      if (!Array.isArray(value)) return null;
      const opts = optionsOf(typeOptions);
      const names = value
        .map((id) => opts.find((x) => x.id === id)?.name)
        .filter((n): n is string => !!n);
      return names.length ? names.join(', ') : null;
    }
    default:
      return null;
  }
}

/** The names a select or multiSelect value stands for. */
export function valueToNames(type: ColumnType, value: unknown, typeOptions: TypeOptions): string[] {
  if (type === 'select') {
    const t = valueToText('select', value, typeOptions);
    return t ? [t] : [];
  }
  if (type === 'multiSelect') {
    const opts = optionsOf(typeOptions);
    return (Array.isArray(value) ? value : [])
      .map((id) => opts.find((x) => x.id === id)?.name)
      .filter((n): n is string => !!n);
  }
  const t = valueToText(type, value, typeOptions);
  if (!t) return [];
  return [t.trim()].filter(Boolean);
}

export function splitNames(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(',')) {
    const t = part.trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

const TRUE_WORDS = ['true', 'yes', 'y', '1', 'checked', 'on', 'x'];
const FALSE_WORDS = ['false', 'no', 'n', '0', 'unchecked', 'off'];

export function parseNumberText(text: string): number | undefined {
  const t = text.trim().replace(/[,$\s]/g, '').replace(/%$/, '');
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export function parseDateText(text: string): { start: string } | undefined {
  const t = text.trim();
  if (isDateOrDateTime(t)) return { start: t };
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  let y: number, mo: number, d: number;
  if (m) {
    mo = +m[1];
    d = +m[2];
    y = +m[3];
  } else if ((m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(t))) {
    y = +m[1];
    mo = +m[2];
    d = +m[3];
  } else return undefined;
  if (!realDay(y, mo, d)) return undefined;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return { start: `${p(y, 4)}-${p(mo)}-${p(d)}` };
}

/** Parse text into a stored value of the target type; undefined when it cannot. */
export function textToValue(type: ColumnType, text: string): unknown | undefined {
  const t = text.trim();
  if (!t) return undefined;
  switch (type) {
    case 'text': {
      if (text.length > LIMITS.maxTextLength) return undefined;
      return text;
    }
    case 'number':
      return parseNumberText(t);
    case 'checkbox': {
      const w = t.toLowerCase();
      if (TRUE_WORDS.includes(w)) return true;
      if (FALSE_WORDS.includes(w)) return false;
      return undefined;
    }
    case 'date':
      return parseDateText(t);
    case 'url':
    case 'email':
    case 'phone': {
      const r = validateCell({ id: 'x', name: 'x', type, typeOptions: {} }, t);
      return r.ok && r.value !== null ? r.value : undefined;
    }
    default:
      return undefined;
  }
}
