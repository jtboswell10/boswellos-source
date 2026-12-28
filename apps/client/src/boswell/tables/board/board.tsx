// BoswellOS databases (AGPL-3.0).
// The board: rows as cards in columns made from one select column. Every other
// part of the database screen (search, filter, sort, fields, row panel) is the
// same one the table uses; this file only draws the cards and moves them.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import * as liveRegion from "@atlaskit/pragmatic-drag-and-drop-live-region";
import { useTranslation } from "react-i18next";
import { isTempRowId, makeTempRow } from "../cache";
import { cellToText } from "../cells/format";
import { resolveRowId, useCreateRow, useReorderRow, useUpdateCells } from "../queries";
import type { TableProperty, TableRow } from "../types";
import { CARD_TYPE, COLUMN_TYPE, type MoveTarget } from "./board-card";
import { BoardColumnView } from "./board-column";
import {
  CARD_PAGE,
  NO_VALUE_KEY,
  beforeForEdge,
  buildColumns,
  planDrop,
  selectProperties,
  type DropPlan,
  type DropTarget,
} from "./board-model";
import classes from "./board.module.css";

export interface BoardProps {
  /** The database page id. */
  pageId: string;
  /** Every loaded row, in the overall order. */
  rows: TableRow[];
  /** All columns in display order, hidden ones left out (primary first). */
  visibleProperties: TableProperty[];
  /** Every column of the database. */
  allProperties: TableProperty[];
  groupBy: string | undefined;
  canEdit: boolean;
  /** No sort, filter or search: a drop may also set the place of a card. */
  reorderOk: boolean;
  embedded?: boolean;
  countLabel?: string;
  /** Row loading: the board keeps asking until everything is here. */
  hasMore: boolean;
  fetching: boolean;
  loadFailed: boolean;
  /** Changes whenever new rows arrive, so each page is asked for once. */
  loadToken: unknown;
  onLoadMore: () => void;
  onRetryLoad: () => void;
  onOpenRow: (rowId: string) => void;
  onDeleteRows: (rowIds: string[]) => void;
  onGroupBy: (propertyId: string) => void;
  /** Present only when the person can make columns. */
  onCreateStatus?: () => void;
}

export function Board(props: BoardProps) {
  const { t } = useTranslation();
  const { allProperties, groupBy, canEdit, onGroupBy, onCreateStatus } = props;
  const selects = useMemo(() => selectProperties(allProperties), [allProperties]);
  const group = useMemo(() => selects.find((p) => p.id === groupBy), [selects, groupBy]);

  if (!group) {
    return (
      <div className={`${classes.wrap} ${props.embedded ? classes.embedded : ""}`} data-testid="board">
        <div className={classes.chooser} data-testid="board-no-grouping">
          {selects.length > 0 ? (
            <>
              <Text fw={500}>{t("Choose a column to group by")}</Text>
              <Group gap="xs" justify="center">
                {selects.map((p) => (
                  <Button key={p.id} variant="light" size="compact-md" onClick={() => onGroupBy(p.id)}>
                    {p.name}
                  </Button>
                ))}
              </Group>
            </>
          ) : (
            <>
              <Text fw={500}>{t("A board needs a select column")}</Text>
              {canEdit && onCreateStatus && (
                <Button variant="light" size="compact-md" onClick={onCreateStatus}>
                  {t("Create a Status column")}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }
  return <GroupedBoard {...props} group={group} />;
}

function GroupedBoard({
  pageId,
  rows,
  visibleProperties,
  group,
  canEdit,
  reorderOk,
  embedded,
  countLabel,
  hasMore,
  fetching,
  loadFailed,
  loadToken,
  onLoadMore,
  onRetryLoad,
  onOpenRow,
  onDeleteRows,
}: BoardProps & { group: TableProperty }) {
  const { t } = useTranslation();
  // Only the stable functions are kept, so the memoised columns do not redraw.
  const { mutateAsync: updateCellsAsync } = useUpdateCells(pageId);
  const { mutateAsync: createRowAsync } = useCreateRow(pageId);
  const { mutate: reorderMutate } = useReorderRow(pageId);
  const callbacks = useRef({ onOpenRow, onDeleteRows });
  callbacks.current = { onOpenRow, onDeleteRows };
  const contextId = useMemo(() => Symbol("board"), []);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const pendingFocus = useRef<string | null>(null);

  // ---- loading every page ----

  const askedFor = useRef<unknown>(null);
  useEffect(() => {
    if (!hasMore || fetching || loadFailed) return;
    if (askedFor.current === loadToken) return;
    askedFor.current = loadToken;
    onLoadMore();
  }, [hasMore, fetching, loadFailed, loadToken, onLoadMore]);

  // ---- grouping (memoised: only rows or the grouped column change it) ----

  const columns = useMemo(() => buildColumns(rows, group, canEdit), [rows, group, canEdit]);
  const optionIds = useMemo(
    () => new Set((group.typeOptions?.options ?? []).map((o) => o.id)),
    [group],
  );
  const primary = useMemo(() => visibleProperties.find((p) => p.isPrimary), [visibleProperties]);
  const fields = useMemo(
    () => visibleProperties.filter((p) => !p.isPrimary && p.id !== group.id),
    [visibleProperties, group.id],
  );
  const moveTargets = useMemo<MoveTarget[]>(
    () => [
      { key: NO_VALUE_KEY, name: t("No value") },
      ...(group.typeOptions?.options ?? []).map((o) => ({ key: o.id, name: o.name })),
    ],
    [group, t],
  );

  // ---- doing things ----

  const latest = useRef({ rows, columns, group, optionIds, reorderOk, primary, moveTargets });
  latest.current = { rows, columns, group, optionIds, reorderOk, primary, moveTargets };

  const titleOf = useCallback(
    (rowId: string) => {
      const { rows: all, primary: p } = latest.current;
      const row = all.find((r) => r.id === rowId);
      const text = row && p ? cellToText(p, row.cells[p.id]).trim() : "";
      return text || t("Untitled");
    },
    [t],
  );

  const columnName = useCallback(
    (key: string) => latest.current.moveTargets.find((m) => m.key === key)?.name ?? "",
    [],
  );

  const applyPlan = useCallback(
    (plan: DropPlan) => {
      const groupId = latest.current.group.id;
      const sendReorder = () => {
        if (plan.afterRowId === undefined) return;
        reorderMutate({ rowId: plan.rowId, afterRowId: plan.afterRowId });
      };
      if (plan.cell) {
        // The reorder waits for the cell change. If that fails the card goes
        // back (the hook rolls it back) and no reorder is sent.
        updateCellsAsync({ rowId: plan.rowId, patch: { [groupId]: plan.cell.value } })
          .then(sendReorder, () => undefined);
      } else {
        sendReorder();
      }
    },
    [updateCellsAsync, reorderMutate],
  );

  const moveCard = useCallback(
    (rowId: string, columnKey: string) => {
      const { group: g } = latest.current;
      void updateCellsAsync({ rowId, patch: { [g.id]: columnKey === NO_VALUE_KEY ? null : columnKey } })
        .then(() => undefined, () => undefined);
      pendingFocus.current = rowId;
      liveRegion.announce(
        t("Moved {{title}} to {{column}}.", { title: titleOf(rowId), column: columnName(columnKey) }),
      );
    },
    [updateCellsAsync, titleOf, columnName, t],
  );

  const addCard = useCallback(
    (columnKey: string) => {
      const { group: g } = latest.current;
      const cells = columnKey === NO_VALUE_KEY ? {} : { [g.id]: columnKey };
      const temp = makeTempRow(pageId, cells);
      createRowAsync({ temp, cells }).then(
        (created) => callbacks.current.onOpenRow(created.id),
        () => undefined,
      );
    },
    [createRowAsync, pageId],
  );

  const deleteCard = useCallback((rowId: string) => callbacks.current.onDeleteRows([rowId]), []);
  const openCard = useCallback((rowId: string) => callbacks.current.onOpenRow(rowId), []);

  const showMore = useCallback(
    (key: string) => setLimits((l) => ({ ...l, [key]: (l[key] ?? CARD_PAGE) + CARD_PAGE })),
    [],
  );

  // After "Move to" the card shows up in its new column; keep the keyboard there.
  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const card = Array.from(boardRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? []).find(
      (c) => c.dataset.cardId === id,
    );
    const el = card?.querySelector<HTMLElement>('[role="button"]');
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  }, [rows]);

  // ---- dragging ----

  useEffect(() => {
    const board = boardRef.current;
    if (!board || !canEdit) return;
    const stopScroll = autoScrollForElements({
      element: board,
      canScroll: ({ source }) => source.data.contextId === contextId,
    });
    const stopMonitor = monitorForElements({
      canMonitor: ({ source }) => source.data.type === CARD_TYPE && source.data.contextId === contextId,
      onDrop: ({ source, location }) => {
        const over = location.current.dropTargets[0];
        if (!over) return;
        const rowId = source.data.rowId as string;
        const cur = latest.current;
        let target: DropTarget | null = null;
        if (over.data.type === CARD_TYPE) {
          const edge = extractClosestEdge(over.data);
          const col = cur.columns.find((c) => c.key === over.data.columnKey);
          if (col && (edge === "top" || edge === "bottom")) {
            target = {
              columnKey: col.key,
              beforeRowId: beforeForEdge(col.rows, rowId, over.data.rowId as string, edge),
            };
          }
        } else if (over.data.type === COLUMN_TYPE) {
          target = { columnKey: over.data.columnKey as string, beforeRowId: null };
        }
        if (!target) return;
        const plan = planDrop({
          rows: cur.rows,
          groupId: cur.group.id,
          optionIds: cur.optionIds,
          rowId,
          target,
          reorderOk: cur.reorderOk,
          usable: (id) => !isTempRowId(resolveRowId(id)),
        });
        if (!plan) return;
        applyPlan(plan);
        liveRegion.announce(
          t("Moved {{title}} to {{column}}.", { title: titleOf(rowId), column: columnName(target.columnKey) }),
        );
      },
    });
    return () => {
      stopScroll();
      stopMonitor();
    };
  }, [canEdit, contextId, applyPlan, titleOf, columnName, t]);

  return (
    <div className={`${classes.wrap} ${embedded ? classes.embedded : ""}`} data-testid="board">
      {fetching && hasMore && !loadFailed && (
        <Text size="xs" c="dimmed" className={classes.status} role="status">
          {t("Loading more rows…")}
        </Text>
      )}
      {loadFailed && (
        <Alert color="red" py={6} mb={4} icon={<IconAlertTriangle size={16} />} role="alert">
          <Group gap="xs">
            <Text size="sm">{t("Some rows could not be loaded.")}</Text>
            <Button size="compact-sm" variant="default" onClick={onRetryLoad}>
              {t("Try again")}
            </Button>
          </Group>
        </Alert>
      )}
      <div ref={boardRef} className={classes.board}>
        {columns.map((column) => (
          <BoardColumnView
            key={column.key}
            column={column}
            limit={limits[column.key] ?? CARD_PAGE}
            incomplete={hasMore}
            primary={primary}
            fields={fields}
            moveTargets={moveTargets}
            canEdit={canEdit}
            reorderOk={reorderOk}
            contextId={contextId}
            onOpen={openCard}
            onMove={moveCard}
            onDelete={deleteCard}
            onAdd={addCard}
            onShowMore={showMore}
          />
        ))}
      </div>
      {countLabel && (
        <Text size="xs" c="dimmed" pt={4}>
          {countLabel}
        </Text>
      )}
    </div>
  );
}
