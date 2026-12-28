// BoswellOS databases (AGPL-3.0).
// The pure part of the board: which card is in which column, and what a drop
// should change. No React in here, so it is easy to test.
import type { SelectOption, TableProperty, TableRow } from "../types";

/** The key of the "No value" column. Option ids are 8 characters, so this cannot clash. */
export const NO_VALUE_KEY = "__none__";

export interface BoardColumn {
  key: string;
  /** The option id this column stands for, or null for "No value". */
  optionId: string | null;
  option: SelectOption | null;
  rows: TableRow[];
}

export function selectProperties(properties: TableProperty[]): TableProperty[] {
  return properties.filter((p) => p.type === "select");
}

/** The column a row belongs to. An option that no longer exists counts as "No value". */
export function columnKeyOf(
  row: TableRow,
  groupId: string,
  optionIds: ReadonlySet<string>,
): string {
  const v = row.cells[groupId];
  return typeof v === "string" && optionIds.has(v) ? v : NO_VALUE_KEY;
}

/**
 * "No value" first, then the options in their saved order. Empty columns are
 * kept. "No value" is left out when it is empty and the person cannot edit.
 * Rows keep the order they came in.
 */
export function buildColumns(
  rows: TableRow[],
  property: TableProperty,
  canEdit: boolean,
): BoardColumn[] {
  const options = property.typeOptions?.options ?? [];
  const ids = new Set(options.map((o) => o.id));
  const buckets = new Map<string, TableRow[]>();
  buckets.set(NO_VALUE_KEY, []);
  for (const o of options) buckets.set(o.id, []);
  for (const row of rows) {
    (buckets.get(columnKeyOf(row, property.id, ids)) as TableRow[]).push(row);
  }
  const columns: BoardColumn[] = [];
  const none = buckets.get(NO_VALUE_KEY) as TableRow[];
  if (none.length > 0 || canEdit) {
    columns.push({ key: NO_VALUE_KEY, optionId: null, option: null, rows: none });
  }
  for (const o of options) {
    columns.push({ key: o.id, optionId: o.id, option: o, rows: buckets.get(o.id) as TableRow[] });
  }
  return columns;
}

export interface DropTarget {
  /** The column the card lands in. */
  columnKey: string;
  /** The card it lands directly before, or null for the end of the column. */
  beforeRowId: string | null;
}

export interface DropPlan {
  rowId: string;
  /** Set the grouped cell. `value` is null for "No value". */
  cell: { value: string | null } | null;
  /**
   * Move the row after this one in the overall order (null = first). `undefined`
   * means do not reorder at all.
   */
  afterRowId: string | null | undefined;
}

/**
 * What a drop should do, or null when nothing changes.
 *
 * `rows` is the overall order. A card dropped at the top of a column goes
 * directly before that column's first card in the overall order, at the bottom
 * directly after its last one, in the middle directly after the card above.
 * `usable` says whether an id may be sent to the server (not a temporary one);
 * a row that is not usable is skipped for the one before it.
 */
export function planDrop(args: {
  rows: TableRow[];
  groupId: string;
  optionIds: ReadonlySet<string>;
  rowId: string;
  target: DropTarget;
  reorderOk: boolean;
  usable?: (id: string) => boolean;
}): DropPlan | null {
  const { rows, groupId, optionIds, rowId, target, reorderOk } = args;
  const usable = args.usable ?? (() => true);
  const dragged = rows.find((r) => r.id === rowId);
  if (!dragged || target.beforeRowId === rowId) return null;
  const fromKey = columnKeyOf(dragged, groupId, optionIds);
  const sameColumn = fromKey === target.columnKey;
  const cell = sameColumn
    ? null
    : { value: target.columnKey === NO_VALUE_KEY ? null : target.columnKey };

  if (!reorderOk) {
    return sameColumn ? null : { rowId, cell, afterRowId: undefined };
  }

  const without = rows.filter((r) => r.id !== rowId);
  const inTarget = without.filter((r) => columnKeyOf(r, groupId, optionIds) === target.columnKey);
  let pos = inTarget.length;
  if (target.beforeRowId !== null) {
    const i = inTarget.findIndex((r) => r.id === target.beforeRowId);
    if (i >= 0) pos = i;
  }

  if (sameColumn) {
    const current = rows.filter((r) => columnKeyOf(r, groupId, optionIds) === fromKey);
    if (current.findIndex((r) => r.id === rowId) === pos) return null;
  }

  if (inTarget.length === 0) return { rowId, cell, afterRowId: undefined };

  const anchor = pos === 0 ? without.indexOf(inTarget[0]) - 1 : without.indexOf(inTarget[pos - 1]);
  let i = anchor;
  while (i >= 0 && !usable(without[i].id)) i -= 1;
  return { rowId, cell, afterRowId: i >= 0 ? without[i].id : null };
}

/** The "before" card for a drop on the top or bottom half of `overRowId`. */
export function beforeForEdge(
  columnRows: TableRow[],
  draggedId: string,
  overRowId: string,
  edge: "top" | "bottom",
): string | null {
  const list = columnRows.filter((r) => r.id !== draggedId);
  const i = list.findIndex((r) => r.id === overRowId);
  if (i < 0) return null;
  if (edge === "top") return list[i].id;
  return list[i + 1]?.id ?? null;
}

/** "Status", or "Status 2", "Status 3"... when the name is taken (any letter case). */
export function freshColumnName(base: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Cards drawn per column before "Show more". */
export const CARD_PAGE = 50;
