// BoswellOS databases (AGPL-3.0).
// Pure formatting and parsing for cell values. No React in here, so it is easy
// to test and to reuse on the row panel, the grid and the importer.
import dayjs from "dayjs";
import type {
  CellValue,
  DateValue,
  OptionColor,
  PageValue,
  PropertyType,
  SelectOption,
  TableProperty,
  PropertyTypeOptions,
} from "../types";
import { OPTION_COLORS } from "../types";

export interface ParseResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

const ok = <T,>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = <T,>(error: string): ParseResult<T> => ({ ok: false, error });

// ---------------------------------------------------------------------------
// Emptiness
// ---------------------------------------------------------------------------

export function isDateValue(v: unknown): v is DateValue {
  return !!v && typeof v === "object" && typeof (v as DateValue).start === "string";
}

export function isPageValue(v: unknown): v is PageValue {
  return !!v && typeof v === "object" && typeof (v as PageValue).pageId === "string";
}

/** True when a cell holds nothing worth showing. The server treats these as an absent key. */
export function isEmptyCell(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "number") return Number.isNaN(value);
  if (typeof value === "boolean") return false;
  if (Array.isArray(value)) return value.length === 0;
  if (isDateValue(value)) return value.start === "";
  if (isPageValue(value)) return value.pageId === "";
  return true;
}

/**
 * Turn whatever an editor produced into what we send: a clean value or null.
 * Never returns an empty string, an empty array or NaN.
 * An unchecked checkbox is an empty cell, so it becomes null (clears the key).
 */
export function cleanCellValue(
  type: PropertyType,
  raw: unknown,
): CellValue | null {
  if (raw === undefined || raw === null) return null;
  switch (type) {
    case "text":
    case "url":
    case "email":
    case "phone": {
      if (typeof raw !== "string") return null;
      return raw.trim() === "" ? null : raw;
    }
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
      return raw;
    }
    case "checkbox":
      return raw === true ? true : null;
    case "date": {
      if (!isDateValue(raw) || raw.start === "") return null;
      const out: DateValue = { start: raw.start };
      if (raw.end) out.end = raw.end;
      return out;
    }
    case "select":
      return typeof raw === "string" && raw !== "" ? raw : null;
    case "multiSelect": {
      if (!Array.isArray(raw)) return null;
      const ids = Array.from(new Set(raw.filter((x) => typeof x === "string" && x)));
      return ids.length ? (ids as string[]) : null;
    }
    case "page":
      return isPageValue(raw) && raw.pageId ? { pageId: raw.pageId } : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export type NumberFormat = NonNullable<PropertyTypeOptions["format"]>;

export function formatNumber(
  value: number | null | undefined,
  format: NumberFormat = "plain",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  switch (format) {
    case "comma":
      return new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format(value);
    case "currency":
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value);
    case "percent":
      // The stored number is what the person typed: 50 means 50%.
      return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format(value)}%`;
    case "plain":
    default:
      return String(value);
  }
}

/** The text shown in an edit box: the raw number, no symbols. */
export function numberToInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return String(value);
}

/** Accepts "1,234.5", "$12", "50%", " -3 ". Empty text gives null (clear the cell). */
export function parseNumberInput(text: string): ParseResult<number | null> {
  const trimmed = text.trim();
  if (trimmed === "") return ok(null);
  const cleaned = trimmed.replace(/[$,%\s]/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) {
    return fail("Enter a number");
  }
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return fail("Enter a number");
  return ok(n);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(s: string): boolean {
  return DATE_ONLY.test(s);
}

export function todayString(now: Date = new Date()): string {
  return dayjs(now).format("YYYY-MM-DD");
}

/** Split a stored date or datetime into the local date and, if it has one, time. */
export function splitDateTime(s: string | undefined | null): {
  date: string | null;
  time: string | null;
} {
  if (!s) return { date: null, time: null };
  if (isDateOnly(s)) return { date: s, time: null };
  const d = dayjs(s);
  if (!d.isValid()) return { date: null, time: null };
  return { date: d.format("YYYY-MM-DD"), time: d.format("HH:mm") };
}

/** Build the stored string. A time makes it a full ISO datetime in UTC. */
export function joinDateTime(date: string, time: string | null): string {
  if (!time) return date;
  const d = dayjs(`${date}T${time}`);
  return d.isValid() ? d.toISOString() : date;
}

function formatOne(s: string, includeTime: boolean, withYear: boolean): string {
  const parts = splitDateTime(s);
  if (!parts.date) return "";
  const d = dayjs(parts.date);
  let out = d.format(withYear ? "MMM D, YYYY" : "MMM D");
  if (includeTime && parts.time) out += ` ${dayjs(`2000-01-01T${parts.time}`).format("h:mm A")}`;
  return out;
}

export function formatDateValue(
  value: DateValue | null | undefined,
  includeTime = false,
): string {
  if (!value || !value.start) return "";
  const start = formatOne(value.start, includeTime, true);
  if (!value.end) return start;
  const end = formatOne(value.end, includeTime, true);
  return end ? `${start} → ${end}` : start;
}

/** A date range must not end before it starts. Returns the value with end dropped if it is bad. */
export function normalizeDateValue(value: DateValue): DateValue {
  if (!value.end) return { start: value.start };
  const a = dayjs(value.start);
  const b = dayjs(value.end);
  if (!a.isValid() || !b.isValid() || b.isBefore(a)) return { start: value.start };
  return { start: value.start, end: value.end };
}

// ---------------------------------------------------------------------------
// Links: url, email, phone
// ---------------------------------------------------------------------------

export function normalizeUrl(text: string): string {
  const t = text.trim();
  if (!t) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return t;
  return `https://${t}`;
}

/** The link target for a url cell, or null when it is not safe to link (for example javascript:). */
export function urlHref(text: string): string | null {
  const href = normalizeUrl(text);
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function emailHref(text: string): string | null {
  const t = text.trim();
  return isValidEmail(t) ? `mailto:${t}` : null;
}

export function phoneHref(text: string): string | null {
  const t = text.trim();
  if (!/\d/.test(t)) return null;
  const digits = t.replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : null;
}

export function isValidEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}

export function hrefFor(type: PropertyType, text: string): string | null {
  if (type === "url") return urlHref(text);
  if (type === "email") return emailHref(text);
  if (type === "phone") return phoneHref(text);
  return null;
}

// ---------------------------------------------------------------------------
// Typed text for the inline editors
// ---------------------------------------------------------------------------

/** Parse what the person typed into an inline editor into a cell value (null clears). */
export function parseCellText(
  type: PropertyType,
  text: string,
): ParseResult<CellValue | null> {
  switch (type) {
    case "text":
      return ok(text.trim() === "" ? null : text);
    case "number": {
      const r = parseNumberInput(text);
      return r.ok ? ok(r.value) : r;
    }
    case "url": {
      const t = text.trim();
      if (!t) return ok(null);
      return urlHref(t) ? ok(t) : fail("Enter a web address");
    }
    case "email": {
      const t = text.trim();
      if (!t) return ok(null);
      return isValidEmail(t) ? ok(t) : fail("Enter an email address");
    }
    case "phone": {
      const t = text.trim();
      if (!t) return ok(null);
      return /\d/.test(t) && /^[\d\s()+\-.xX#*]+$/.test(t)
        ? ok(t)
        : fail("Enter a phone number");
    }
    default:
      return fail("Not a text column");
  }
}

// ---------------------------------------------------------------------------
// Select options
// ---------------------------------------------------------------------------

export function optionsOf(property: Pick<TableProperty, "typeOptions">): SelectOption[] {
  return property.typeOptions?.options ?? [];
}

export function optionById(
  options: SelectOption[],
  id: string,
): SelectOption | undefined {
  return options.find((o) => o.id === id);
}

export function filterOptions(options: SelectOption[], query: string): SelectOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options.filter((o) => o.name.toLowerCase().includes(q));
}

export function hasOptionNamed(options: SelectOption[], name: string): boolean {
  const n = name.trim().toLowerCase();
  return options.some((o) => o.name.trim().toLowerCase() === n);
}

/** Next color for a new option: cycle through the palette by how many exist. */
export function nextOptionColor(options: SelectOption[]): OptionColor {
  return OPTION_COLORS[(options.length + 1) % OPTION_COLORS.length];
}

export function pillStyle(color: OptionColor | string): {
  background: string;
  color: string;
} {
  const c = (OPTION_COLORS as readonly string[]).includes(color) ? color : "gray";
  return {
    background: `var(--mantine-color-${c}-light)`,
    color: `var(--mantine-color-${c}-light-color)`,
  };
}

export function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

// ---------------------------------------------------------------------------
// Plain text version of any cell (labels, search, tests, copy)
// ---------------------------------------------------------------------------

export function cellToText(
  property: Pick<TableProperty, "type" | "typeOptions">,
  value: CellValue | undefined,
  pageTitle?: (pageId: string) => string | undefined,
): string {
  if (isEmptyCell(value) && property.type !== "checkbox") return "";
  switch (property.type) {
    case "text":
    case "url":
    case "email":
    case "phone":
      return typeof value === "string" ? value : "";
    case "number":
      return typeof value === "number"
        ? formatNumber(value, property.typeOptions?.format ?? "plain")
        : "";
    case "checkbox":
      return value === true ? "Checked" : "Unchecked";
    case "date":
      return isDateValue(value)
        ? formatDateValue(value, !!property.typeOptions?.includeTime)
        : "";
    case "select": {
      const o = typeof value === "string" ? optionById(optionsOf(property), value) : undefined;
      return o?.name ?? "";
    }
    case "multiSelect": {
      if (!Array.isArray(value)) return "";
      const opts = optionsOf(property);
      return value
        .map((id) => optionById(opts, id)?.name)
        .filter(Boolean)
        .join(", ");
    }
    case "page":
      return isPageValue(value) ? pageTitle?.(value.pageId) ?? "" : "";
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Columns of a view
// ---------------------------------------------------------------------------

export const DEFAULT_WIDTH = 180;
export const MIN_WIDTH = 80;
export const MAX_WIDTH = 800;
export const TITLE_DEFAULT_WIDTH = 260;

export function defaultWidthFor(property: TableProperty): number {
  if (property.isPrimary) return TITLE_DEFAULT_WIDTH;
  switch (property.type) {
    case "checkbox":
      return 110;
    case "number":
      return 140;
    case "date":
      return 190;
    case "multiSelect":
      return 220;
    default:
      return DEFAULT_WIDTH;
  }
}

export function clampWidth(w: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(w)));
}

export function widthFor(
  property: TableProperty,
  widths: Record<string, number> | undefined,
): number {
  const w = widths?.[property.id];
  return typeof w === "number" && Number.isFinite(w) ? clampWidth(w) : defaultWidthFor(property);
}

/**
 * The columns a view shows, in order. The primary (title) column is always
 * first and never hidden. Properties missing from `order` keep their base
 * order after the ones that are listed.
 */
export function visibleProperties(
  properties: TableProperty[],
  hidden: string[] | undefined,
  order: string[] | undefined,
): TableProperty[] {
  const primary = properties.find((p) => p.isPrimary);
  const rest = properties.filter((p) => !p.isPrimary);
  const rank = new Map<string, number>();
  (order ?? []).forEach((id, i) => rank.set(id, i));
  const ordered = rest
    .map((p, base) => ({ p, base }))
    .sort((a, b) => {
      const ra = rank.has(a.p.id) ? (rank.get(a.p.id) as number) : Infinity;
      const rb = rank.has(b.p.id) ? (rank.get(b.p.id) as number) : Infinity;
      if (ra !== rb) return ra < rb ? -1 : 1;
      return a.base - b.base;
    })
    .map((x) => x.p)
    .filter((p) => !(hidden ?? []).includes(p.id));
  return primary ? [primary, ...ordered] : ordered;
}
