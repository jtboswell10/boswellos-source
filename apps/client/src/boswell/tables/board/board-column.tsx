// BoswellOS databases (AGPL-3.0).
import { memo, useEffect, useRef, useState } from "react";
import { Button, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { useTranslation } from "react-i18next";
import { pillStyle } from "../cells/format";
import type { TableProperty } from "../types";
import { BoardCard, CARD_TYPE, COLUMN_TYPE, type MoveTarget } from "./board-card";
import { type BoardColumn } from "./board-model";
import classes from "./board.module.css";

export interface BoardColumnViewProps {
  column: BoardColumn;
  limit: number;
  /** True while not every row is loaded, so counts are a lower bound. */
  incomplete: boolean;
  primary: TableProperty | undefined;
  fields: TableProperty[];
  moveTargets: MoveTarget[];
  canEdit: boolean;
  reorderOk: boolean;
  contextId: symbol;
  onOpen: (rowId: string) => void;
  onMove: (rowId: string, columnKey: string) => void;
  onDelete: (rowId: string) => void;
  onAdd: (columnKey: string) => void;
  onShowMore: (columnKey: string) => void;
}

function BoardColumnImpl({
  column,
  limit,
  incomplete,
  primary,
  fields,
  moveTargets,
  canEdit,
  reorderOk,
  contextId,
  onOpen,
  onMove,
  onDelete,
  onAdd,
  onShowMore,
}: BoardColumnViewProps) {
  const { t } = useTranslation();
  const sectionRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [over, setOver] = useState(false);

  const name = column.option?.name ?? t("No value");
  const count = column.rows.length;
  const countText = `${count.toLocaleString("en-US")}${incomplete ? "+" : ""}`;
  const shown = column.rows.slice(0, limit);
  const hidden = count - shown.length;

  useEffect(() => {
    const section = sectionRef.current;
    const list = listRef.current;
    if (!section || !list) return;
    const mine = (data: Record<string | symbol, unknown>) =>
      data.type === CARD_TYPE && data.contextId === contextId;
    const cleanups = [
      autoScrollForElements({ element: list, canScroll: ({ source }) => mine(source.data) }),
    ];
    if (canEdit) {
      cleanups.push(
        dropTargetForElements({
          element: section,
          canDrop: ({ source }) =>
            mine(source.data) && (reorderOk || source.data.columnKey !== column.key),
          getData: () => ({ type: COLUMN_TYPE, columnKey: column.key }),
          onDrag: ({ location }) => setOver(location.current.dropTargets[0]?.element === section),
          onDragLeave: () => setOver(false),
          onDrop: () => setOver(false),
        }),
      );
    }
    return combine(...cleanups);
  }, [canEdit, reorderOk, column.key, contextId]);

  return (
    <section ref={sectionRef} className={classes.column} data-column-key={column.key} data-over={over || undefined}>
      <div className={classes.columnHeader}>
        {column.option ? (
          <span
            style={{
              ...pillStyle(column.option.color),
              borderRadius: 4,
              padding: "1px 8px",
              fontSize: "var(--mantine-font-size-sm)",
              fontWeight: 500,
              overflowWrap: "anywhere",
            }}
          >
            {name}
          </span>
        ) : (
          <Text size="sm" fw={500} c="dimmed">
            {name}
          </Text>
        )}
        <span className={classes.columnCount}>{countText}</span>
      </div>
      <ul ref={listRef} className={classes.list} aria-label={name}>
        {shown.map((row) => (
          <BoardCard
            key={row.id}
            row={row}
            primary={primary}
            fields={fields}
            columnKey={column.key}
            moveTargets={moveTargets}
            canEdit={canEdit}
            reorderOk={reorderOk}
            contextId={contextId}
            onOpen={onOpen}
            onMove={onMove}
            onDelete={onDelete}
          />
        ))}
        {over && reorderOk && <li aria-hidden="true" className={classes.dropLineEnd} />}
      </ul>
      <div className={classes.columnFooter}>
        {hidden > 0 && (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            aria-label={t("Show more cards in {{name}}", { name })}
            onClick={() => onShowMore(column.key)}
          >
            {t("Show more")}
          </Button>
        )}
        {canEdit && (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            justify="flex-start"
            leftSection={<IconPlus size={14} />}
            aria-label={t("New card in {{name}}", { name })}
            onClick={() => onAdd(column.key)}
          >
            {t("New")}
          </Button>
        )}
      </div>
    </section>
  );
}

export const BoardColumnView = memo(BoardColumnImpl);
