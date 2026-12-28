// BoswellOS databases (AGPL-3.0).
// TanStack Query hooks for every databases route. Cell edits, row add, row
// delete and reorder update the cache first, and roll back with a toast when
// the server says no.
import { useCallback } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import {
  lostCountFrom,
  tablesApi,
  tablesErrorMessage,
  type CreateTableInput,
  type PropertyUpdateInput,
  type PropertyUpdateResult,
  type RowCreateInput,
} from "./api";
import {
  allRows,
  insertRows,
  isTempRowId,
  makeTempRow,
  moveRow,
  patchRow,
  removeRows,
  mergeServerMeta,
  swapRow,
  type RowsData,
} from "./cache";
import { ROWS_PAGE_SIZE, tablesKeys, type RowsParams } from "./keys";
import type {
  CellPatch,
  PropertyType,
  PropertyTypeOptions,
  TableInfo,
  TableProperty,
  TableRow,
  TableView,
  ViewConfig,
} from "./types";

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function useTableInfo(pageId: string | undefined) {
  return useQuery({
    queryKey: tablesKeys.info(pageId ?? ""),
    queryFn: () => tablesApi.info(pageId as string),
    enabled: !!pageId,
    staleTime: 30_000,
  });
}

export function useTableRows(pageId: string | undefined, params: RowsParams) {
  return useInfiniteQuery({
    queryKey: tablesKeys.rows(pageId ?? "", params),
    enabled: !!pageId,
    initialPageParam: 0,
    staleTime: 15_000,
    queryFn: ({ pageParam }) =>
      tablesApi.queryRows({
        pageId: pageId as string,
        ...(params.filter ? { filter: params.filter } : {}),
        ...(params.sorts.length ? { sorts: params.sorts } : {}),
        ...(params.search.trim() ? { search: params.search.trim() } : {}),
        offset: pageParam,
        limit: ROWS_PAGE_SIZE,
      }),
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      const last = pages[pages.length - 1];
      if (!last || last.items.length === 0) return undefined;
      return loaded < last.total ? loaded : undefined;
    },
  });
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

type Snapshot = [readonly unknown[], RowsData | undefined][];

function snapshotRows(qc: QueryClient, pageId: string): Snapshot {
  return qc.getQueriesData<RowsData>({ queryKey: tablesKeys.rowsAll(pageId) });
}

function restoreRows(qc: QueryClient, snap: Snapshot) {
  for (const [key, data] of snap) qc.setQueryData(key, data);
}

function updateRowsCaches(
  qc: QueryClient,
  pageId: string,
  fn: (data: RowsData) => RowsData,
) {
  qc.setQueriesData<RowsData>({ queryKey: tablesKeys.rowsAll(pageId) }, (old) =>
    old ? fn(old) : old,
  );
}

function updateInfo(
  qc: QueryClient,
  pageId: string,
  fn: (info: TableInfo) => TableInfo,
) {
  qc.setQueryData<TableInfo>(tablesKeys.info(pageId), (old) => (old ? fn(old) : old));
}

function findCachedRow(qc: QueryClient, pageId: string, rowId: string): TableRow | undefined {
  for (const [, data] of snapshotRows(qc, pageId)) {
    const hit = allRows(data).find((r) => r.id === rowId);
    if (hit) return hit;
  }
  return undefined;
}

/** Real ids for rows that were added here before the server answered. */
const realIds = new Map<string, string>();
export const resolveRowId = (id: string) => realIds.get(id) ?? id;

function toast(message: string) {
  notifications.show({ message, color: "red" });
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export function useUpdateCells(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const mutation = useMutation<
    TableRow | undefined,
    unknown,
    { rowId: string; patch: CellPatch },
    { inverse: CellPatch }
  >({
    scope: { id: `tables-rows-${pageId}` },
    mutationFn: async ({ rowId, patch }) => {
      const id = resolveRowId(rowId);
      if (isTempRowId(id)) throw new Error("The new row was not saved");
      const res = await tablesApi.updateRows({
        pageId,
        updates: [{ rowId: id, cells: patch }],
      });
      return res.items[0];
    },
    onMutate: async ({ rowId, patch }) => {
      await qc.cancelQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      const before = findCachedRow(qc, pageId, rowId);
      const inverse: CellPatch = {};
      for (const key of Object.keys(patch)) {
        inverse[key] = before && key in before.cells ? before.cells[key] : null;
      }
      updateRowsCaches(qc, pageId, (d) => patchRow(d, rowId, patch));
      return { inverse };
    },
    onSuccess: (row) => {
      if (!row) return;
      // Keep the server's row metadata (page link, updatedAt) but not its
      // cells: the person may have changed them again while this was in flight.
      updateRowsCaches(qc, pageId, (d) => mergeServerMeta(d, row));
    },
    onError: (err, { rowId }, ctx) => {
      if (ctx) {
        updateRowsCaches(qc, pageId, (d) => patchRow(d, resolveRowId(rowId), ctx.inverse));
      }
      toast(tablesErrorMessage(err, t("Could not save that change")));
    },
  });
  return mutation;
}

export function useCreateRow(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const mutation = useMutation<
    TableRow,
    unknown,
    { temp: TableRow; cells?: CellPatch; afterRowId?: string | null },
    undefined
  >({
    scope: { id: `tables-rows-${pageId}` },
    mutationFn: async ({ temp, cells, afterRowId }) => {
      const row: RowCreateInput = cells && Object.keys(cells).length ? { cells } : {};
      const res = await tablesApi.createRows({
        pageId,
        rows: [row],
        ...(afterRowId ? { afterRowId: resolveRowId(afterRowId) } : {}),
      });
      const created = res.items[0];
      realIds.set(temp.id, created.id);
      return created;
    },
    onMutate: async ({ temp, afterRowId }) => {
      await qc.cancelQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      updateRowsCaches(qc, pageId, (d) => insertRows(d, [temp], afterRowId ?? null));
      updateInfo(qc, pageId, (i) => ({ ...i, rowCount: i.rowCount + 1 }));
      return undefined;
    },
    onSuccess: (created, { temp }) => {
      updateRowsCaches(qc, pageId, (d) => swapRow(d, temp.id, created));
    },
    onError: (err, { temp }) => {
      updateRowsCaches(qc, pageId, (d) => removeRows(d, [temp.id]));
      updateInfo(qc, pageId, (i) => ({ ...i, rowCount: Math.max(0, i.rowCount - 1) }));
      toast(tablesErrorMessage(err, t("Could not add the row")));
    },
  });

  /** Add a row now (it shows up at once). Returns the temporary row. */
  const add = useCallback(
    (opts: { cells?: CellPatch; afterRowId?: string | null } = {}) => {
      const temp = makeTempRow(pageId, opts.cells ?? {});
      mutation.mutate({ temp, cells: opts.cells, afterRowId: opts.afterRowId });
      return temp;
    },
    [mutation, pageId],
  );
  return { ...mutation, add };
}

export function useDeleteRows(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();

  const restore = useMutation({
    scope: { id: `tables-rows-${pageId}` },
    mutationFn: (rowIds: string[]) => tablesApi.restoreRows({ pageId, rowIds }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      qc.invalidateQueries({ queryKey: tablesKeys.info(pageId) });
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not bring the rows back"))),
  });

  const del = useMutation<{ ok: boolean }, unknown, string[], { snap: Snapshot }>({
    scope: { id: `tables-rows-${pageId}` },
    mutationFn: (rowIds) =>
      tablesApi.deleteRows({ pageId, rowIds: rowIds.map(resolveRowId).filter((i) => !isTempRowId(i)) }),
    onMutate: async (rowIds) => {
      await qc.cancelQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      const snap = snapshotRows(qc, pageId);
      updateRowsCaches(qc, pageId, (d) => removeRows(d, rowIds));
      updateInfo(qc, pageId, (i) => ({
        ...i,
        rowCount: Math.max(0, i.rowCount - rowIds.length),
      }));
      return { snap };
    },
    onError: (err, rowIds, ctx) => {
      if (ctx) restoreRows(qc, ctx.snap);
      updateInfo(qc, pageId, (i) => ({ ...i, rowCount: i.rowCount + rowIds.length }));
      toast(tablesErrorMessage(err, t("Could not delete the rows")));
    },
  });

  /** Delete rows, then offer Undo for a few seconds. */
  const deleteWithUndo = useCallback(
    (rowIds: string[]) => {
      if (rowIds.length === 0) return;
      del.mutate(rowIds, {
        onSuccess: () => {
          const real = rowIds.map(resolveRowId).filter((i) => !isTempRowId(i));
          if (real.length === 0) return;
          const key = `tables-undo-${real[0]}-${Date.now()}`;
          notifications.show({
            id: key,
            autoClose: 8000,
            withCloseButton: true,
            message: (
              <UndoMessage
                text={
                  real.length === 1
                    ? t("1 row deleted")
                    : t("{{count}} rows deleted", { count: real.length })
                }
                label={t("Undo")}
                onUndo={() => {
                  notifications.hide(key);
                  restore.mutate(real);
                }}
              />
            ),
          });
        },
      });
    },
    [del, restore, t],
  );

  return { deleteWithUndo, del, restore };
}

export function useReorderRow(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<
    TableRow,
    unknown,
    { rowId: string; afterRowId: string | null },
    { snap: Snapshot }
  >({
    scope: { id: `tables-rows-${pageId}` },
    mutationFn: ({ rowId, afterRowId }) =>
      tablesApi.reorderRow({
        pageId,
        rowId: resolveRowId(rowId),
        afterRowId: afterRowId ? resolveRowId(afterRowId) : null,
      }),
    onMutate: async ({ rowId, afterRowId }) => {
      await qc.cancelQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      const snap = snapshotRows(qc, pageId);
      updateRowsCaches(qc, pageId, (d) => moveRow(d, rowId, afterRowId));
      return { snap };
    },
    onSuccess: (row) => {
      updateRowsCaches(qc, pageId, (d) => mergeServerMeta(d, row));
    },
    onError: (err, _v, ctx) => {
      if (ctx) restoreRows(qc, ctx.snap);
      toast(tablesErrorMessage(err, t("Could not move the row")));
    },
  });
}

export function useCreateRowPage(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (rowId: string) =>
      tablesApi.createRowPage({ pageId, rowId: resolveRowId(rowId) }),
    onSuccess: (row) => {
      updateRowsCaches(qc, pageId, (d) => mergeServerMeta(d, row));
      // The page now exists under the database in the space tree.
      qc.invalidateQueries({ queryKey: ["sidebar-pages"] });
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not add a page"))),
  });
}

// ---------------------------------------------------------------------------
// Properties (columns)
// ---------------------------------------------------------------------------

export function sortByPosition<T extends { position: string }>(list: T[]): T[] {
  return list.slice().sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
}

export function useCreateProperty(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<
    TableProperty,
    unknown,
    { name: string; type: PropertyType; typeOptions?: PropertyTypeOptions; afterPropertyId?: string }
  >({
    mutationFn: (input) => tablesApi.createProperty({ pageId, ...input }),
    onSuccess: (property) => {
      updateInfo(qc, pageId, (i) => ({
        ...i,
        properties: sortByPosition([...i.properties.filter((p) => p.id !== property.id), property]),
      }));
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not add the column"))),
  });
}

export function useUpdateProperty(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<PropertyUpdateResult, unknown, Omit<PropertyUpdateInput, "pageId"> & { quiet?: boolean }>({
    scope: { id: `tables-props-${pageId}` },
    mutationFn: ({ quiet: _quiet, ...input }) =>
      tablesApi.updateProperty({ pageId, ...input }),
    onSuccess: (res, vars) => {
      updateInfo(qc, pageId, (i) => ({
        ...i,
        properties: sortByPosition(
          i.properties.map((p) => (p.id === res.property.id ? res.property : p)),
        ),
      }));
      if (vars.type !== undefined || res.converted > 0 || res.lost > 0) {
        qc.invalidateQueries({ queryKey: tablesKeys.rowsAll(pageId) });
      }
    },
    onError: (err, vars) => {
      // A 409 is a question, not a failure: the caller asks and retries with force.
      if (lostCountFrom(err) !== null) return;
      if (!vars.quiet) toast(tablesErrorMessage(err, t("Could not change the column")));
    },
  });
}

export function useDeleteProperty(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<{ ok: boolean }, unknown, string>({
    mutationFn: (propertyId) => tablesApi.deleteProperty({ pageId, propertyId }),
    onSuccess: (_r, propertyId) => {
      updateInfo(qc, pageId, (i) => ({
        ...i,
        properties: i.properties.filter((p) => p.id !== propertyId),
      }));
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not delete the column"))),
  });
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export function useCreateView(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<TableView, unknown, { name: string; type?: TableView["type"]; config?: ViewConfig }>({
    mutationFn: (input) => tablesApi.createView({ pageId, ...input }),
    onSuccess: (view) => {
      updateInfo(qc, pageId, (i) => ({
        ...i,
        views: sortByPosition([...i.views.filter((v) => v.id !== view.id), view]),
      }));
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not add the view"))),
  });
}

export function useUpdateView(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<
    TableView,
    unknown,
    { viewId: string; name?: string; config?: ViewConfig },
    { previous?: TableView }
  >({
    scope: { id: `tables-views-${pageId}` },
    mutationFn: (input) => tablesApi.updateView({ pageId, ...input }),
    onMutate: async ({ viewId, name, config }) => {
      await qc.cancelQueries({ queryKey: tablesKeys.info(pageId) });
      const previous = qc
        .getQueryData<TableInfo>(tablesKeys.info(pageId))
        ?.views.find((v) => v.id === viewId);
      updateInfo(qc, pageId, (i) => ({
        ...i,
        views: i.views.map((v) =>
          v.id === viewId
            ? { ...v, ...(name !== undefined ? { name } : {}), ...(config ? { config } : {}) }
            : v,
        ),
      }));
      return { previous };
    },
    onError: (err, { viewId }, ctx) => {
      if (ctx?.previous) {
        updateInfo(qc, pageId, (i) => ({
          ...i,
          views: i.views.map((v) => (v.id === viewId ? (ctx.previous as TableView) : v)),
        }));
      }
      toast(tablesErrorMessage(err, t("Could not save the view")));
    },
  });
}

export function useDeleteView(pageId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<{ ok: boolean }, unknown, string>({
    mutationFn: (viewId) => tablesApi.deleteView({ pageId, viewId }),
    onSuccess: (_r, viewId) => {
      updateInfo(qc, pageId, (i) => ({ ...i, views: i.views.filter((v) => v.id !== viewId) }));
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not delete the view"))),
  });
}

// ---------------------------------------------------------------------------
// Creating a database
// ---------------------------------------------------------------------------

export function useCreateTable() {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation<TableInfo, unknown, CreateTableInput>({
    mutationFn: (input) => tablesApi.create(input),
    onSuccess: (info) => {
      qc.setQueryData(tablesKeys.info(info.page.id), info);
    },
    onError: (err) => toast(tablesErrorMessage(err, t("Could not create the database"))),
  });
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

function UndoMessage({
  text,
  label,
  onUndo,
}: {
  text: string;
  label: string;
  onUndo: () => void;
}) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="md">
      <Text size="sm">{text}</Text>
      <Button size="compact-sm" variant="light" onClick={onUndo}>
        {label}
      </Button>
    </Group>
  );
}

