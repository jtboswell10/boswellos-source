// BoswellOS databases (AGPL-3.0).
// One function per route in docs/boswell/tables-contract.md. The shared axios
// client unwraps the response to the app envelope, so `.data` is the payload.
import api from "@/lib/api-client";
import type {
  CellPatch,
  FilterGroup,
  PropertyType,
  PropertyTypeOptions,
  RowsPage,
  SortRule,
  TableInfo,
  TableProperty,
  TableRow,
  TableView,
  ViewConfig,
} from "./types";

export interface CreateTableInput {
  spaceId: string;
  parentPageId?: string;
  title?: string;
  icon?: string;
  properties?: {
    name: string;
    type: PropertyType;
    typeOptions?: PropertyTypeOptions;
    isPrimary?: boolean;
  }[];
}

export interface RowsQueryInput {
  pageId: string;
  viewId?: string;
  filter?: FilterGroup | null;
  sorts?: SortRule[];
  search?: string;
  offset?: number;
  limit?: number;
}

export interface RowCreateInput {
  cells?: CellPatch;
  rowPageId?: string;
}

export interface RowUpdateInput {
  rowId: string;
  cells?: CellPatch;
  rowPageId?: string | null;
}

export interface PropertyUpdateInput {
  pageId: string;
  propertyId: string;
  name?: string;
  type?: PropertyType;
  typeOptions?: PropertyTypeOptions;
  afterPropertyId?: string | null;
  force?: boolean;
}

export interface PropertyUpdateResult {
  property: TableProperty;
  converted: number;
  lost: number;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await api.post<T>(url, body);
  return res.data;
}

export const tablesApi = {
  create: (input: CreateTableInput) => post<TableInfo>("/tables/create", input),
  info: (pageId: string) => post<TableInfo>("/tables/info", { pageId }),

  createProperty: (input: {
    pageId: string;
    name: string;
    type: PropertyType;
    typeOptions?: PropertyTypeOptions;
    afterPropertyId?: string;
  }) => post<TableProperty>("/tables/properties/create", input),
  updateProperty: (input: PropertyUpdateInput) =>
    post<PropertyUpdateResult>("/tables/properties/update", input),
  deleteProperty: (input: { pageId: string; propertyId: string }) =>
    post<{ ok: boolean }>("/tables/properties/delete", input),

  queryRows: (input: RowsQueryInput) => post<RowsPage>("/tables/rows/query", input),
  createRows: (input: { pageId: string; rows: RowCreateInput[]; afterRowId?: string | null }) =>
    post<{ items: TableRow[] }>("/tables/rows/create", input),
  updateRows: (input: { pageId: string; updates: RowUpdateInput[] }) =>
    post<{ items: TableRow[] }>("/tables/rows/update", input),
  deleteRows: (input: { pageId: string; rowIds: string[] }) =>
    post<{ ok: boolean }>("/tables/rows/delete", input),
  restoreRows: (input: { pageId: string; rowIds: string[] }) =>
    post<{ items: TableRow[] }>("/tables/rows/restore", input),
  reorderRow: (input: { pageId: string; rowId: string; afterRowId: string | null }) =>
    post<TableRow>("/tables/rows/reorder", input),
  createRowPage: (input: { pageId: string; rowId: string }) =>
    post<TableRow>("/tables/rows/page", input),

  createView: (input: { pageId: string; name: string; type?: TableView["type"]; config?: ViewConfig }) =>
    post<TableView>("/tables/views/create", input),
  updateView: (input: {
    pageId: string;
    viewId: string;
    name?: string;
    config?: ViewConfig;
    afterViewId?: string | null;
  }) => post<TableView>("/tables/views/update", input),
  deleteView: (input: { pageId: string; viewId: string }) =>
    post<{ ok: boolean }>("/tables/views/delete", input),
};

export type TablesApi = typeof tablesApi;

/** The server error message for a failed call, or a fallback. */
export function tablesErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: unknown } }; message?: string };
  const m = e?.response?.data?.message;
  if (typeof m === "string" && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  return fallback;
}

/** 409 from a type change: how many cells would be lost, or null if it is not that error. */
export function lostCountFrom(err: unknown): number | null {
  const e = err as { response?: { status?: number; data?: { lost?: unknown; data?: { lost?: unknown } } } };
  if (e?.response?.status !== 409) return null;
  const d = e.response.data;
  const lost = d?.lost ?? d?.data?.lost;
  return typeof lost === "number" ? lost : 0;
}

/** The server's "Databases are not ready yet" answer (503), or null for any other error. */
export function notReadyMessage(err: unknown): string | null {
  const e = err as { response?: { status?: number; data?: { message?: unknown } } };
  if (e?.response?.status !== 503) return null;
  const m = e.response.data?.message;
  return typeof m === "string" && m ? m : "Databases are not ready yet. Try again in a minute.";
}
