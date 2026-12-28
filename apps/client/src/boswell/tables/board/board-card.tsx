// BoswellOS databases (AGPL-3.0).
// One card. Memoised, and it asks for nothing beyond what the cell displays
// already do, so a column of 50 stays cheap.
import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ActionIcon, Menu } from "@mantine/core";
import { IconCheck, IconDots, IconExternalLink, IconTrash } from "@tabler/icons-react";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { attachClosestEdge, extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { useTranslation } from "react-i18next";
import { isTempRowId } from "../cache";
import { cellToText, isEmptyCell } from "../cells/format";
import { getCellType } from "../cells/registry";
import { resolveRowId } from "../queries";
import type { TableProperty, TableRow } from "../types";
import classes from "./board.module.css";

export const CARD_TYPE = "board-card";
export const COLUMN_TYPE = "board-column";

export interface MoveTarget {
  key: string;
  name: string;
}

export interface BoardCardProps {
  row: TableRow;
  primary: TableProperty | undefined;
  /** The fields to show, in order, without the title and the grouped column. */
  fields: TableProperty[];
  columnKey: string;
  moveTargets: MoveTarget[];
  canEdit: boolean;
  /** True when dropping on a card may also set its place. */
  reorderOk: boolean;
  contextId: symbol;
  onOpen: (rowId: string) => void;
  onMove: (rowId: string, columnKey: string) => void;
  onDelete: (rowId: string) => void;
}

function BoardCardImpl({
  row,
  primary,
  fields,
  columnKey,
  moveTargets,
  canEdit,
  reorderOk,
  contextId,
  onOpen,
  onMove,
  onDelete,
}: BoardCardProps) {
  const { t } = useTranslation();
  const itemRef = useRef<HTMLLIElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [edge, setEdge] = useState<"top" | "bottom" | null>(null);
  const saved = !isTempRowId(resolveRowId(row.id));

  const title = primary ? cellToText(primary, row.cells[primary.id]).trim() : "";

  useEffect(() => {
    const el = itemRef.current;
    if (!el || !canEdit) return;
    // With text selected on the page, the browser would drag that text and not
    // the card. Clearing it on press lets the card go.
    const clearSelection = () => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) selection.removeAllRanges();
    };
    el.addEventListener("pointerdown", clearSelection);
    const cleanups = [
      () => el.removeEventListener("pointerdown", clearSelection),
      draggable({
        element: el,
        canDrag: () => !isTempRowId(resolveRowId(row.id)),
        getInitialData: () => ({ type: CARD_TYPE, rowId: row.id, columnKey, contextId }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
    ];
    if (reorderOk) {
      cleanups.push(
        dropTargetForElements({
          element: el,
          canDrop: ({ source }) =>
            source.data.type === CARD_TYPE &&
            source.data.contextId === contextId &&
            source.data.rowId !== row.id,
          getData: ({ input, element }) =>
            attachClosestEdge(
              { type: CARD_TYPE, rowId: row.id, columnKey },
              { input, element, allowedEdges: ["top", "bottom"] },
            ),
          onDrag: ({ self }) => {
            const e = extractClosestEdge(self.data);
            setEdge(e === "top" || e === "bottom" ? e : null);
          },
          onDragLeave: () => setEdge(null),
          onDrop: () => setEdge(null),
        }),
      );
    }
    return combine(...cleanups);
  }, [canEdit, reorderOk, row.id, columnKey, contextId]);

  const open = () => onOpen(row.id);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Only when the card itself has focus, so a link inside keeps its own Enter.
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };

  const shown = fields.filter((p) => {
    const v = row.cells[p.id];
    return p.type === "checkbox" ? v === true : !isEmptyCell(v);
  });

  return (
    <li
      ref={itemRef}
      className={classes.card}
      data-card-id={row.id}
      data-dragging={dragging || undefined}
    >
      {edge && <div className={classes.dropLine} data-edge={edge} />}
      <div className={classes.cardBody} role="button" tabIndex={0} onClick={open} onKeyDown={onKeyDown}>
        <div className={`${classes.cardTitle} ${title ? "" : classes.cardTitleEmpty}`}>
          {title || t("Untitled")}
        </div>
        {shown.map((p) => {
          const Display = getCellType(p.type).Display;
          return (
            <div key={p.id} className={classes.cardField}>
              {p.type === "checkbox" && <span className={classes.cardFieldName}>{p.name}</span>}
              <Display property={p} value={row.cells[p.id]} wrap={false} />
            </div>
          );
        })}
      </div>
      <CardMenu
        title={title || t("Untitled")}
        rowId={row.id}
        columnKey={columnKey}
        moveTargets={moveTargets}
        canEdit={canEdit}
        saved={saved}
        onOpen={open}
        onMove={onMove}
        onDelete={onDelete}
      />
    </li>
  );
}

/**
 * The button is a plain button until it is first used, then the real menu takes
 * its place already open. A column of cards does not pay for fifty menus.
 */
function CardMenu({
  title,
  rowId,
  columnKey,
  moveTargets,
  canEdit,
  saved,
  onOpen,
  onMove,
  onDelete,
}: {
  title: string;
  rowId: string;
  columnKey: string;
  moveTargets: MoveTarget[];
  canEdit: boolean;
  saved: boolean;
  onOpen: () => void;
  onMove: (rowId: string, columnKey: string) => void;
  onDelete: (rowId: string) => void;
}) {
  const { t } = useTranslation();
  const [armed, setArmed] = useState(false);
  const label = t("Options for {{title}}", { title });
  const button = (
    <ActionIcon
      variant="subtle"
      color="gray"
      size="sm"
      className={classes.menuBtn}
      aria-label={label}
      aria-haspopup="menu"
      onClick={armed ? undefined : () => setArmed(true)}
    >
      <IconDots size={14} />
    </ActionIcon>
  );
  if (!armed) return button;
  return (
    <Menu defaultOpened position="bottom-end" shadow="md" withinPortal width={200}>
      <Menu.Target>{button}</Menu.Target>
      <Menu.Dropdown>
        {canEdit && (
          <>
            <Menu.Label>{t("Move to")}</Menu.Label>
            {moveTargets.map((m) => (
              <Menu.Item
                key={m.key}
                aria-current={m.key === columnKey ? "true" : undefined}
                disabled={!saved}
                rightSection={m.key === columnKey ? <IconCheck size={14} /> : null}
                onClick={() => m.key !== columnKey && onMove(rowId, m.key)}
              >
                {m.name}
              </Menu.Item>
            ))}
            <Menu.Divider />
          </>
        )}
        <Menu.Item leftSection={<IconExternalLink size={14} />} onClick={onOpen}>
          {t("Open")}
        </Menu.Item>
        {canEdit && (
          <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => onDelete(rowId)}>
            {t("Delete row")}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

export const BoardCard = memo(BoardCardImpl);
