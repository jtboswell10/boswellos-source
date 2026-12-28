// BoswellOS databases (AGPL-3.0).
// Pure updaters for the cached row pages (a TanStack infinite query). They
// never mutate their input, so the query hooks can use them for optimistic
// updates and for rollback.
import type { InfiniteData } from "@tanstack/react-query";
import type { CellPatch, CellValue, RowsPage, TableRow } from "./types";

export type RowsData = InfiniteData<RowsPage, unknown>;

export function allRows(data: RowsData | undefined): TableRow[] {
  return data ? data.pages.flatMap((p) => p.items) : [];
}

export function totalOf(data: RowsData | undefined): number {
  if (!data || data.pages.length === 0) return 0;
  return data.pages[data.pages.length - 1].total;
}

/** Apply a cell patch (null clears a key) to a row's cells. */
export function applyCellPatch(
  cells: Record<string, CellValue>,
  patch: CellPatch,
): Record<string, CellValue> {
  const next = { ...cells };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

function mapRows(data: RowsData, fn: (row: TableRow) => TableRow): RowsData {
  return {
    ...data,
    pages: data.pages.map((page) => ({ ...page, items: page.items.map(fn) })),
  };
}

export function patchRow(
  data: RowsData,
  rowId: string,
  patch: CellPatch,
  extra?: Partial<TableRow>,
): RowsData {
  return mapRows(data, (row) =>
    row.id === rowId
      ? { ...row, ...extra, cells: applyCellPatch(row.cells, patch) }
      : row,
  );
}

/** Take the server's metadata for a row (page link, position, updatedAt) and keep local cells. */
export function mergeServerMeta(data: RowsData, row: TableRow): RowsData {
  return mapRows(data, (r) =>
    r.id === row.id
      ? { ...r, rowPage: row.rowPage, position: row.position || r.position, updatedAt: row.updatedAt }
      : r,
  );
}

/** Replace rows by id with the server's version. Rows not loaded here are skipped. */
export function replaceRows(data: RowsData, rows: TableRow[]): RowsData {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return mapRows(data, (row) => byId.get(row.id) ?? row);
}

/**
 * Swap a temporary row for the server row. The local cells are kept, because
 * the person may already have edited the new row while the create was in
 * flight, and the server row only knows the cells it was created with.
 */
export function swapRow(data: RowsData, tempId: string, row: TableRow): RowsData {
  return mapRows(data, (r) => (r.id === tempId ? { ...row, cells: r.cells } : r));
}

function withTotal(data: RowsData, delta: number): RowsData {
  return {
    ...data,
    pages: data.pages.map((p) => ({ ...p, total: Math.max(0, p.total + delta) })),
  };
}

export function removeRows(data: RowsData, rowIds: Iterable<string>): RowsData {
  const ids = new Set(rowIds);
  let removed = 0;
  const pages = data.pages.map((page) => {
    const items = page.items.filter((r) => {
      if (ids.has(r.id)) {
        removed += 1;
        return false;
      }
      return true;
    });
    return { ...page, items };
  });
  return withTotal({ ...data, pages }, -removed);
}

/**
 * Insert rows after `afterRowId`, or at the end of what is loaded when it is
 * null or unknown. Loaded pages keep their sizes loosely: items go into the
 * page that holds the anchor, or the last page.
 */
export function insertRows(
  data: RowsData,
  rows: TableRow[],
  afterRowId: string | null = null,
): RowsData {
  if (rows.length === 0) return data;
  if (data.pages.length === 0) return data;
  let target = data.pages.length - 1;
  let at = data.pages[target].items.length;
  if (afterRowId) {
    for (let p = 0; p < data.pages.length; p++) {
      const i = data.pages[p].items.findIndex((r) => r.id === afterRowId);
      if (i >= 0) {
        target = p;
        at = i + 1;
        break;
      }
    }
  }
  const pages = data.pages.map((page, p) => {
    if (p !== target) return page;
    const items = page.items.slice();
    items.splice(at, 0, ...rows);
    return { ...page, items };
  });
  return withTotal({ ...data, pages }, rows.length);
}

/** Move a row after another (null = first). Position strings are refreshed by the server reply. */
export function moveRow(
  data: RowsData,
  rowId: string,
  afterRowId: string | null,
): RowsData {
  const flat = allRows(data);
  const row = flat.find((r) => r.id === rowId);
  if (!row) return data;
  const without = flat.filter((r) => r.id !== rowId);
  let at = 0;
  if (afterRowId) {
    const i = without.findIndex((r) => r.id === afterRowId);
    at = i >= 0 ? i + 1 : without.length;
  }
  without.splice(at, 0, row);
  // Re-chunk into the same page sizes so offsets stay honest.
  let cursor = 0;
  const pages = data.pages.map((page) => {
    const size = page.items.length;
    const items = without.slice(cursor, cursor + size);
    cursor += size;
    return { ...page, items };
  });
  return { ...data, pages };
}

export function makeTempRow(pageId: string, cells: CellPatch = {}): TableRow {
  const now = new Date().toISOString();
  const clean: Record<string, CellValue> = {};
  for (const [k, v] of Object.entries(cells)) if (v !== null && v !== undefined) clean[k] = v;
  return {
    id: `tmp-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`,
    pageId,
    cells: clean,
    position: "",
    rowPage: null,
    createdAt: now,
    updatedAt: now,
  };
}

export const isTempRowId = (id: string) => id.startsWith("tmp-");
