// BoswellOS databases (AGPL-3.0).
import type { FilterGroup, SortRule } from "./types";

export interface RowsParams {
  filter: FilterGroup | null;
  sorts: SortRule[];
  search: string;
}

export const tablesKeys = {
  all: ["tables"] as const,
  info: (pageId: string) => ["tables", "info", pageId] as const,
  rowsAll: (pageId: string) => ["tables", "rows", pageId] as const,
  rows: (pageId: string, params: RowsParams) =>
    ["tables", "rows", pageId, params] as const,
};

export const ROWS_PAGE_SIZE = 200;
