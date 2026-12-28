// BoswellOS databases (AGPL-3.0).
// The database screen: toolbar row plus grid, and the row panel. Used for the
// full page and, with `embedded`, inline inside a page.
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { ActionIcon, Alert, Button, Group, Skeleton, Stack, Text, Tooltip } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconTable, IconTextWrap } from "@tabler/icons-react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { buildPageUrl } from "@/features/page/page.utils";
import { allRows, totalOf } from "./cache";
import { TABLE_ROOT_ATTR } from "./editor-events";
import { CellEnvContext, type CellEnv } from "./cells/env";
import {
  clampWidth,
  nextOptionColor,
  optionsOf,
  visibleProperties,
} from "./cells/format";
import { Board } from "./board/board";
import { freshColumnName, selectProperties } from "./board/board-model";
import { GroupByMenu } from "./board/group-by-menu";
import { TableGrid } from "./grid/table-grid";
import {
  useCreateProperty,
  useCreateRow,
  useCreateRowPage,
  useCreateView,
  useDeleteProperty,
  useDeleteRows,
  useDeleteView,
  useReorderRow,
  useTableInfo,
  useTableRows,
  useUpdateCells,
  useUpdateProperty,
} from "./queries";
import { lostCountFrom, notReadyMessage, tablesErrorMessage } from "./api";
import { RowPanel } from "./row-panel";
import {
  AddPropertyButton,
  FieldsButton,
  FilterButton,
  PropertyMenu,
  SearchBox,
  SortButton,
  ViewTabs,
  countConditions,
  newOptionId,
} from "./toolbar-entry";
import type {
  CellValue,
  FilterGroup,
  PropertyType,
  PropertyTypeOptions,
  SelectOption,
  TableInfo,
  TableProperty,
  TableView as TableViewData,
} from "./types";
import { useViewConfig } from "./use-view-config";
import classes from "./tables.module.css";

export interface TableViewProps {
  /** The database page id (uuid or slug id). */
  pageId: string;
  /** True when the person may edit this page. The database can still refuse. */
  editable: boolean;
  /** Inline inside a page: fixed height, own scroll. */
  embedded?: boolean;
  /** Shown above the toolbar, for the full-page title. */
  titleSlot?: ReactNode;
  loadingTitleSlot?: ReactNode;
}

export function TableView(props: TableViewProps) {
  const { pageId, titleSlot, loadingTitleSlot } = props;
  const { t } = useTranslation();
  const infoQuery = useTableInfo(pageId);

  if (infoQuery.isPending) {
    return (
      <div className={classes.root}>
        {loadingTitleSlot}
        <TableSkeleton />
      </div>
    );
  }

  if (infoQuery.isError || !infoQuery.data) {
    return (
      <div className={classes.root}>
        {titleSlot}
        <Alert
          color="red"
          icon={<IconAlertTriangle size={16} />}
          title={t("This database could not be loaded")}
          mt="md"
        >
          <Group>
            <Text size="sm">
              {notReadyMessage(infoQuery.error) ?? t("Check your connection and try again.")}
            </Text>
            <Button size="compact-sm" variant="default" onClick={() => void infoQuery.refetch()}>
              {t("Try again")}
            </Button>
          </Group>
        </Alert>
      </div>
    );
  }

  return <LoadedTable {...props} info={infoQuery.data} />;
}

export function TableSkeleton({ testId = "table-skeleton" }: { testId?: string }) {
  return (
    <Stack gap={6} mt="sm" aria-busy="true" aria-label="Loading database" data-testid={testId}>
      <Skeleton height={28} width={260} />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} height={30} />
      ))}
    </Stack>
  );
}

function LoadedTable({
  pageId,
  info,
  editable,
  embedded,
  titleSlot,
}: TableViewProps & { info: TableInfo }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { spaceSlug } = useParams();
  const canEdit = editable && info.canEdit && !info.page.deletedAt;
  const dbId = info.page.id;

  const { view, config, patch, setActiveId, updateView } = useViewConfig(dbId, info.views, canEdit);
  const [search, setSearch] = useState("");
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [filterOpenRequest, setFilterOpenRequest] = useState(0);

  const filter = config.filter ?? null;
  const sorts = config.sorts ?? [];
  const params = useMemo(
    () => ({ filter, sorts, search }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(filter), JSON.stringify(sorts), search],
  );
  const rowsQuery = useTableRows(dbId, params);
  const rows = useMemo(() => allRows(rowsQuery.data), [rowsQuery.data]);
  const total = totalOf(rowsQuery.data);

  const updateCells = useUpdateCells(dbId);
  const createRow = useCreateRow(dbId);
  const { deleteWithUndo } = useDeleteRows(dbId);
  const reorder = useReorderRow(dbId);
  const createRowPage = useCreateRowPage(dbId);
  const createProperty = useCreateProperty(dbId);
  const updateProperty = useUpdateProperty(dbId);
  const deleteProperty = useDeleteProperty(dbId);
  const createView = useCreateView(dbId);
  const deleteView = useDeleteView(dbId);

  const infoRef = useRef(info);
  infoRef.current = info;

  const properties = useMemo(
    () => visibleProperties(info.properties, config.hidden, config.order),
    [info.properties, config.hidden, config.order],
  );
  const allOrdered = useMemo(
    () => visibleProperties(info.properties, [], config.order),
    [info.properties, config.order],
  );

  // ---- cells ----

  const onCellCommit = useCallback(
    (rowId: string, propertyId: string, value: CellValue | null) => {
      updateCells.mutate({ rowId, patch: { [propertyId]: value } });
    },
    [updateCells],
  );

  const createOption = useCallback<CellEnv["createOption"]>(
    async (property, name) => {
      const latest = infoRef.current.properties.find((p) => p.id === property.id) ?? property;
      const existing = optionsOf(latest);
      const option: SelectOption = {
        id: newOptionId(),
        name,
        color: nextOptionColor(existing),
      };
      try {
        const res = await updateProperty.mutateAsync({
          propertyId: property.id,
          typeOptions: { ...(latest.typeOptions ?? {}), options: [...existing, option] },
        });
        return optionsOf(res.property).find((o) => o.id === option.id || o.name === name) ?? option;
      } catch {
        return null;
      }
    },
    [updateProperty],
  );

  const env = useMemo<CellEnv>(
    () => ({ canEdit, createOption, spaceId: info.page.spaceId }),
    [canEdit, createOption, info.page.spaceId],
  );

  // ---- columns ----

  // A 409 from the server means some values would be cleared. Ask in plain
  // words, and send the same change again with force only on a yes.
  const updateConfirmed = useCallback(
    async (
      input: Parameters<typeof updateProperty.mutateAsync>[0],
      title: string,
      describe: (lost: number) => string,
      confirmLabel: string,
    ) => {
      try {
        await updateProperty.mutateAsync({ ...input, quiet: true });
      } catch (err) {
        const lost = lostCountFrom(err);
        if (lost === null) {
          notifications.show({
            message: tablesErrorMessage(err, t("Could not change the column")),
            color: "red",
          });
          return;
        }
        modals.openConfirmModal({
          title,
          children: <Text size="sm">{describe(lost)}</Text>,
          labels: { confirm: confirmLabel, cancel: t("Cancel") },
          confirmProps: { color: "red" },
          onConfirm: () => updateProperty.mutate({ ...input, force: true }),
        });
      }
    },
    [updateProperty, t],
  );

  const lostText = useCallback(
    (lost: number) =>
      lost === 1
        ? t("1 value does not fit and would be cleared. Change anyway?")
        : t("{{count}} values do not fit and would be cleared. Change anyway?", { count: lost }),
    [t],
  );

  const changeType = useCallback(
    (property: TableProperty, type: PropertyType, typeOptions?: PropertyTypeOptions) =>
      updateConfirmed(
        { propertyId: property.id, type, ...(typeOptions ? { typeOptions } : {}) },
        t("Change column type?"),
        lostText,
        t("Change anyway"),
      ),
    [updateConfirmed, lostText, t],
  );

  const editOptions = useCallback(
    (property: TableProperty, options: SelectOption[]) => {
      // Always start from the latest column so ids and other settings are kept.
      const latest = infoRef.current.properties.find((p) => p.id === property.id) ?? property;
      return updateConfirmed(
        { propertyId: property.id, typeOptions: { ...(latest.typeOptions ?? {}), options } },
        t("Remove options?"),
        (lost) =>
          lost === 1
            ? t("1 value uses an option you removed and would be cleared. Change anyway?")
            : t("{{count}} values use options you removed and would be cleared. Change anyway?", { count: lost }),
        t("Change anyway"),
      );
    },
    [updateConfirmed, t],
  );

  const addFilterFor = useCallback(
    (property: TableProperty) => {
      const operator = property.type === "checkbox" ? "isChecked" : "isNotEmpty";
      const next: FilterGroup = {
        op: config.filter?.op ?? "and",
        conditions: [...(config.filter?.conditions ?? []), { propertyId: property.id, operator }],
      };
      patch({ filter: next });
      setFilterOpenRequest((n) => n + 1);
    },
    [config.filter, patch],
  );

  const renderHeaderMenu = useCallback(
    (property: TableProperty, children: ReactNode) => (
      <PropertyMenu
        property={property}
        canEdit={canEdit}
        existingNames={info.properties.filter((p) => p.id !== property.id).map((p) => p.name)}
        onRename={(name) => updateProperty.mutate({ propertyId: property.id, name })}
        onChangeType={(type, typeOptions) => void changeType(property, type, typeOptions)}
        onEditOptions={(options) => void editOptions(property, options)}
        onSetFormat={(typeOptions) =>
          updateProperty.mutate({
            propertyId: property.id,
            typeOptions: { ...(property.typeOptions ?? {}), ...typeOptions },
          })
        }
        onSort={(direction) => patch({ sorts: [{ propertyId: property.id, direction }] })}
        onFilter={() => addFilterFor(property)}
        onHide={() => patch({ hidden: [...(config.hidden ?? []), property.id] })}
        onDelete={() => deleteProperty.mutate(property.id)}
      >
        {children}
      </PropertyMenu>
    ),
    [canEdit, info.properties, updateProperty, changeType, editOptions, patch, addFilterFor, config.hidden, deleteProperty],
  );

  // ---- rows ----

  const onAddRow = useCallback(() => {
    createRow.add();
  }, [createRow]);

  const reorderOk = canEdit && sorts.length === 0 && !filter && !search.trim();

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = rowsQuery;
  const fetchMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const retryLoad = useCallback(() => void fetchNextPage(), [fetchNextPage]);

  const isBoard = view?.type === "board";
  const selectColumns = useMemo(() => selectProperties(info.properties), [info.properties]);

  // A board with no select column can make one: "Status" with three options.
  const createStatusColumn = useCallback(() => {
    const options: SelectOption[] = [
      { id: newOptionId(), name: t("To do"), color: "gray" },
      { id: newOptionId(), name: t("In progress"), color: "blue" },
      { id: newOptionId(), name: t("Done"), color: "green" },
    ];
    createProperty.mutate(
      {
        name: freshColumnName(t("Status"), infoRef.current.properties.map((p) => p.name)),
        type: "select",
        typeOptions: { options },
        afterPropertyId: infoRef.current.properties[infoRef.current.properties.length - 1]?.id,
      },
      { onSuccess: (property) => patch({ groupBy: property.id }) },
    );
  }, [createProperty, patch, t]);

  const filtered = total !== info.rowCount;
  const countLabel = filtered
    ? t("{{shown}} of {{all}} rows", {
        shown: total.toLocaleString("en-US"),
        all: info.rowCount.toLocaleString("en-US"),
      })
    : total === 1
      ? t("1 row")
      : t("{{n}} rows", { n: total.toLocaleString("en-US") });

  const hasControls = countConditions(filter) > 0 || search.trim() !== "";

  const openRow = openRowId ? rows.find((r) => r.id === openRowId) : undefined;

  const emptyState = rowsQuery.isPending ? (
    <TableSkeleton testId="rows-skeleton" />
  ) : (
    <Stack align="center" gap={6} py="xl" data-testid="table-empty">
      <IconTable size={28} opacity={0.5} />
      <Text size="sm" c="dimmed">
        {hasControls ? t("No rows match your filters.") : t("This database has no rows yet.")}
      </Text>
      {canEdit && !hasControls && (
        <Button size="compact-sm" variant="light" onClick={onAddRow}>
          {t("Add the first row")}
        </Button>
      )}
    </Stack>
  );

  const toolbar = (
    <div className={classes.toolbar}>
      <ViewTabs
        views={info.views}
        activeViewId={view?.id ?? ""}
        canEdit={canEdit}
        onSelect={(id) => {
          setActiveId(id);
          setSearch("");
        }}
        onCreate={(name, type) => {
          const groupBy =
            type === "board"
              ? selectProperties(visibleProperties(info.properties, [], []))[0]?.id
              : undefined;
          createView.mutate(
            { name, type, config: groupBy ? { groupBy } : {} },
            { onSuccess: (v: TableViewData) => setActiveId(v.id) },
          );
        }}
        onRename={(viewId, name) => updateView.mutate({ viewId, name })}
        // The tabs ask "Delete this view?" themselves before calling this.
        onDelete={(viewId) => deleteView.mutate(viewId)}
      />
      <div className={classes.toolbarSpacer} />
      <SearchBox value={search} onChange={setSearch} />
      <FilterButton
        properties={info.properties}
        value={filter}
        onChange={(value) => patch({ filter: value })}
        openRequest={filterOpenRequest}
      />
      <SortButton properties={info.properties} value={sorts} onChange={(value) => patch({ sorts: value })} />
      <FieldsButton
        properties={allOrdered}
        hidden={config.hidden ?? []}
        order={config.order ?? []}
        onChange={({ hidden, order }) => patch({ hidden, order })}
      />
      {isBoard ? (
        <GroupByMenu
          properties={selectColumns}
          value={config.groupBy}
          onChange={(groupBy) => patch({ groupBy })}
        />
      ) : (
        <Tooltip label={config.wrap ? t("Cut long text off") : t("Wrap long text")} withArrow>
          <ActionIcon
            variant={config.wrap ? "light" : "subtle"}
            color={config.wrap ? "blue" : "gray"}
            size={30}
            aria-label={t("Wrap cells")}
            aria-pressed={config.wrap === true}
            onClick={() => patch({ wrap: !config.wrap })}
          >
            <IconTextWrap size={16} />
          </ActionIcon>
        </Tooltip>
      )}
    </div>
  );

  if (rowsQuery.isError && !rowsQuery.data) {
    return (
      <div className={classes.root}>
        {titleSlot}
        {toolbar}
        <Alert color="red" icon={<IconAlertTriangle size={16} />} title={t("The rows could not be loaded")}>
          {notReadyMessage(rowsQuery.error) && <Text size="sm" mb="xs">{notReadyMessage(rowsQuery.error)}</Text>}
          <Button size="compact-sm" variant="default" onClick={() => void rowsQuery.refetch()}>
            {t("Try again")}
          </Button>
        </Alert>
      </div>
    );
  }

  return (
    <CellEnvContext.Provider value={env}>
      <div
        className={classes.root}
        data-readonly={canEdit ? undefined : "true"}
        {...{ [TABLE_ROOT_ATTR]: "" }}
      >
        {titleSlot}
        {toolbar}
        {isBoard ? (
          rowsQuery.isPending ? (
            <TableSkeleton testId="rows-skeleton" />
          ) : (
            <Board
              pageId={dbId}
              rows={rows}
              visibleProperties={properties}
              allProperties={info.properties}
              groupBy={config.groupBy}
              canEdit={canEdit}
              reorderOk={reorderOk}
              embedded={embedded}
              countLabel={countLabel}
              hasMore={!!hasNextPage}
              fetching={isFetchingNextPage}
              loadFailed={rowsQuery.isFetchNextPageError}
              loadToken={rowsQuery.data}
              onLoadMore={fetchMore}
              onRetryLoad={retryLoad}
              onOpenRow={setOpenRowId}
              onDeleteRows={deleteWithUndo}
              onGroupBy={(groupBy) => patch({ groupBy })}
              onCreateStatus={canEdit ? createStatusColumn : undefined}
            />
          )
        ) : (
          <TableGrid
            properties={properties}
            rows={rows}
            total={total}
            hasMore={!!rowsQuery.hasNextPage}
            isFetchingMore={rowsQuery.isFetchingNextPage}
            onLoadMore={fetchMore}
            canEdit={canEdit}
            wrap={config.wrap === true}
            widths={config.widths ?? {}}
            onWidthsChange={(widths) =>
              patch({
                widths: Object.fromEntries(Object.entries(widths).map(([k, v]) => [k, clampWidth(v)])),
              })
            }
            onCellCommit={onCellCommit}
            onAddRow={onAddRow}
            onDeleteRows={deleteWithUndo}
            onReorderRow={
              reorderOk ? (rowId, afterRowId) => reorder.mutate({ rowId, afterRowId }) : undefined
            }
            onOpenRow={setOpenRowId}
            renderHeaderMenu={renderHeaderMenu}
            addColumn={
              canEdit ? (
                <AddPropertyButton
                  existingNames={info.properties.map((p) => p.name)}
                  onAdd={(input) =>
                    createProperty.mutate({
                      ...input,
                      afterPropertyId: info.properties[info.properties.length - 1]?.id,
                    })
                  }
                />
              ) : undefined
            }
            embedded={embedded}
            countLabel={countLabel}
            emptyState={emptyState}
          />
        )}
        <RowPanel
          row={openRow}
          properties={allOrdered}
          canEdit={canEdit}
          spaceSlug={spaceSlug}
          onClose={() => setOpenRowId(null)}
          onCommit={onCellCommit}
          addingPage={createRowPage.isPending}
          onAddPage={async (rowId) => {
            const row = await createRowPage.mutateAsync(rowId).catch(() => null);
            if (row?.rowPage) {
              setOpenRowId(null);
              navigate(buildPageUrl(spaceSlug, row.rowPage.slugId, row.rowPage.title ?? undefined));
            }
          }}
        />
      </div>
    </CellEnvContext.Provider>
  );
}
