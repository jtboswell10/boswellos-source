// BoswellOS databases (AGPL-3.0).
// The grid: virtualised rows, sticky header and title column, keyboard
// navigation, column resize, row selection. It is presentational: the data and
// every save go through props, so it is simple to test and to reuse.
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ActionIcon, Button, Checkbox, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useVirtualizer } from "@tanstack/react-virtual";
import { IconArrowsDiagonal, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { CellValue, TableProperty, TableRow } from "../types";
import { EditableCell } from "../cells/cell";
import { getCellType } from "../cells/registry";
import { MIN_WIDTH, clampWidth, widthFor } from "../cells/format";
import type { CommitNav } from "../cells/env";
import { iconForType } from "./icons";
import classes from "../tables.module.css";

export const ROW_HEIGHT = 36;
const CHECK_WIDTH = 40;
/** On a phone the title column's default width is at most this share of the grid, so other columns show beside it. */
export const NARROW_TITLE_SHARE = 0.45;

export interface TableGridProps {
  properties: TableProperty[]; // visible columns, primary first
  rows: TableRow[];
  total: number;
  hasMore: boolean;
  isFetchingMore: boolean;
  onLoadMore: () => void;
  canEdit: boolean;
  wrap: boolean;
  widths: Record<string, number>;
  onWidthsChange: (next: Record<string, number>) => void;
  onCellCommit: (rowId: string, propertyId: string, value: CellValue | null) => void;
  onAddRow: () => void;
  onDeleteRows: (rowIds: string[]) => void;
  /** Present when row order can be changed (no sort, filter or search is active). */
  onReorderRow?: (rowId: string, afterRowId: string | null) => void;
  onOpenRow: (rowId: string) => void;
  renderHeaderMenu: (property: TableProperty, children: ReactNode) => ReactNode;
  addColumn?: ReactNode;
  embedded?: boolean;
  countLabel: ReactNode;
  /** Shown under the header when there are no rows. */
  emptyState?: ReactNode;
}

interface ActiveCell {
  rowId: string;
  propertyId: string;
}
interface EditState extends ActiveCell {
  initialText?: string;
}

interface Layout {
  cols: { property: TableProperty; width: number; left: number }[];
  totalWidth: number;
}

/** One thing to draw in a row or the header: a column, or an empty gap standing in for hidden columns. */
type RenderItem = { col: Layout["cols"][number] } | { gap: number };

const H_BUFFER = 480; // px of columns kept mounted past each side of the visible area

/**
 * Only the columns near the visible area are mounted (the title column always
 * is). The ones skipped become a gap of the same width, so nothing moves.
 */
function itemsFor(layout: Layout, range: { from: number; to: number } | null, forceId?: string): RenderItem[] {
  if (!range) return layout.cols.map((col) => ({ col }));
  const out: RenderItem[] = [];
  let gap = 0;
  layout.cols.forEach((col, i) => {
    const keep = col.property.isPrimary || (i >= range.from && i <= range.to) || col.property.id === forceId;
    if (keep) {
      if (gap > 0) out.push({ gap });
      gap = 0;
      out.push({ col });
    } else {
      gap += col.width;
    }
  });
  return out;
}

function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function TableGrid(props: TableGridProps) {
  const {
    properties,
    rows,
    total,
    hasMore,
    isFetchingMore,
    onLoadMore,
    canEdit,
    wrap,
    widths,
    onWidthsChange,
    onCellCommit,
    onAddRow,
    onDeleteRows,
    onReorderRow,
    onOpenRow,
    renderHeaderMenu,
    addColumn,
    embedded,
    countLabel,
    emptyState,
  } = props;
  const { t } = useTranslation();
  const narrow = useMediaQuery("(max-width: 36em)");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<ActiveCell | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [live, setLive] = useState<Record<string, number>>({});
  const [resizingId, setResizingId] = useState<string | null>(null);

  const checkWidth = canEdit ? CHECK_WIDTH : 0;

  // The grid's own width, for the phone cap on the title column.
  const [gridW, setGridW] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setGridW((w) => (w === el.clientWidth ? w : el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout: Layout = useMemo(() => {
    let left = checkWidth;
    const basis = gridW || (typeof window !== "undefined" ? window.innerWidth : 0) || 390;
    const cols = properties.map((property) => {
      let width = clampWidth(live[property.id] ?? widthFor(property, widths));
      // Default title width only: a width the person set (or is dragging) is kept.
      const resized = live[property.id] !== undefined || widths[property.id] !== undefined;
      if (property.isPrimary && narrow && !resized) {
        width = Math.max(MIN_WIDTH, Math.min(width, Math.round(basis * NARROW_TITLE_SHARE)));
      }
      const col = { property, width, left };
      left += width;
      return col;
    });
    return { cols, totalWidth: left };
  }, [properties, widths, live, checkWidth, narrow, gridW]);

  // Horizontal windowing: which columns are near the visible area.
  const [hRange, setHRange] = useState<{ from: number; to: number } | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const updateRange = useCallback(() => {
    const el = scrollRef.current;
    const { cols } = layoutRef.current;
    if (!el || el.clientWidth === 0 || cols.length < 8) {
      setHRange((r) => (r === null ? r : null));
      return;
    }
    const x = el.scrollLeft - H_BUFFER;
    const x2 = el.scrollLeft + el.clientWidth + H_BUFFER;
    let from = cols.length;
    let to = -1;
    cols.forEach((c, i) => {
      if (c.left + c.width >= x && c.left <= x2) {
        if (i < from) from = i;
        if (i > to) to = i;
      }
    });
    setHRange((r) => (r && r.from === from && r.to === to ? r : { from, to }));
  }, []);
  useLayoutEffect(() => {
    updateRange();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateRange);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout, updateRange]);

  // The active or edited column stays mounted even if it is scrolled out of the window.
  const wantedId = active?.propertyId ?? editing?.propertyId;
  const wantedIdx = wantedId ? layout.cols.findIndex((c) => c.property.id === wantedId) : -1;
  const forceId =
    hRange && wantedIdx >= 0 && (wantedIdx < hRange.from || wantedIdx > hRange.to) ? wantedId : undefined;
  const renderItems = useMemo(() => itemsFor(layout, hRange, forceId), [layout, hRange, forceId]);

  const rowIndexById = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r, i) => m.set(r.id, i));
    return m;
  }, [rows]);

  // Drop selection and focus for rows that no longer exist.
  useEffect(() => {
    setSelected((s) => {
      if (s.size === 0) return s;
      const next = new Set([...s].filter((id) => rowIndexById.has(id)));
      return next.size === s.size ? s : next;
    });
    setActive((a) => (a && !rowIndexById.has(a.rowId) ? null : a));
    setEditing((e) => (e && !rowIndexById.has(e.rowId) ? null : e));
  }, [rowIndexById]);

  const count = Math.max(total, rows.length);
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 900, height: 600 },
  });
  const items = virtualizer.getVirtualItems();

  // Load the next page when the last visible row is close to the end of what is loaded.
  const lastVisible = items.length ? items[items.length - 1].index : -1;
  useEffect(() => {
    if (hasMore && !isFetchingMore && lastVisible >= rows.length - 25) onLoadMore();
  }, [lastVisible, rows.length, hasMore, isFetchingMore, onLoadMore]);

  // ---- editing -----------------------------------------------------------

  const focusGrid = useCallback(() => {
    scrollRef.current?.focus({ preventScroll: true });
  }, []);

  const propertyById = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);

  const moveActive = useCallback(
    (from: ActiveCell, dRow: number, dCol: number, wrapRows = false): ActiveCell | null => {
      let r = rowIndexById.get(from.rowId);
      let c = properties.findIndex((p) => p.id === from.propertyId);
      if (r === undefined || c < 0) return null;
      c += dCol;
      r += dRow;
      if (wrapRows) {
        if (c >= properties.length) {
          c = 0;
          r += 1;
        } else if (c < 0) {
          c = properties.length - 1;
          r -= 1;
        }
      }
      if (r < 0 || r >= rows.length || c < 0 || c >= properties.length) return null;
      return { rowId: rows[r].id, propertyId: properties[c].id };
    },
    [properties, rows, rowIndexById],
  );

  const select = useCallback(
    (cell: ActiveCell | null) => {
      setActive(cell);
      if (!cell) return;
      const r = rowIndexById.get(cell.rowId);
      if (r !== undefined) virtualizer.scrollToIndex(r, { align: "auto" });
      // Scroll sideways by position: the column may not be mounted yet.
      const el = scrollRef.current;
      const { cols } = layoutRef.current;
      const col = cols.find((c) => c.property.id === cell.propertyId);
      if (el && col && !col.property.isPrimary && el.clientWidth > 0) {
        const first = cols[0];
        // On a phone the title column is not pinned, so nothing hides a column.
        const stickyEnd = !narrow && first?.property.isPrimary ? first.left + first.width : 0;
        if (col.left - stickyEnd < el.scrollLeft) el.scrollLeft = Math.max(0, col.left - stickyEnd);
        else if (col.left + col.width > el.scrollLeft + el.clientWidth) {
          el.scrollLeft = col.left + col.width - el.clientWidth;
        }
      }
      requestAnimationFrame(() => {
        const el = scrollRef.current?.querySelector<HTMLElement>(
          `[data-row-id="${cell.rowId}"][data-prop-id="${cell.propertyId}"]`,
        );
        el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      });
    },
    [rowIndexById, virtualizer, narrow],
  );

  const startEdit = useCallback(
    (cell: ActiveCell, initialText?: string) => {
      if (!canEdit) return;
      const property = propertyById.get(cell.propertyId);
      if (!property) return;
      const type = getCellType(property.type);
      if (type.mode === "toggle") {
        const row = rows[rowIndexById.get(cell.rowId) ?? -1];
        if (row) onCellCommit(row.id, property.id, row.cells[property.id] === true ? null : true);
        return;
      }
      if (!type.Editor) return;
      setActive(cell);
      setEditing({ ...cell, initialText });
    },
    [canEdit, propertyById, rows, rowIndexById, onCellCommit],
  );

  const commit = useCallback(
    (cell: ActiveCell, value: CellValue | null, nav?: CommitNav) => {
      const row = rows[rowIndexById.get(cell.rowId) ?? -1];
      setEditing(null);
      if (row && !sameValue(row.cells[cell.propertyId], value)) {
        onCellCommit(cell.rowId, cell.propertyId, value);
      }
      if (nav) {
        const next =
          nav === "down"
            ? moveActive(cell, 1, 0)
            : moveActive(cell, 0, nav === "right" ? 1 : -1, true);
        if (next) select(next);
      }
      requestAnimationFrame(focusGrid);
    },
    [rows, rowIndexById, onCellCommit, moveActive, select, focusGrid],
  );

  const cancel = useCallback(() => {
    setEditing(null);
    requestAnimationFrame(focusGrid);
  }, [focusGrid]);

  // ---- keyboard ----------------------------------------------------------

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // only when the grid itself has focus
    if (editing) return;
    const cell = active ?? (rows.length ? { rowId: rows[0].id, propertyId: properties[0].id } : null);
    if (!cell) return;

    const go = (next: ActiveCell | null) => {
      if (next) {
        e.preventDefault();
        select(next);
      }
    };

    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        const d = e.key === "ArrowDown" ? 1 : -1;
        if (e.altKey && onReorderRow && canEdit && active) {
          e.preventDefault();
          const i = rowIndexById.get(cell.rowId) as number;
          const target = i + d;
          if (target < 0 || target >= rows.length) return;
          // Moving down: after the next row. Moving up: after the row before it.
          const after = d === 1 ? rows[target].id : target === 0 ? null : rows[target - 1].id;
          onReorderRow(cell.rowId, after);
          return;
        }
        if (!active) return go(cell);
        return go(moveActive(cell, d, 0));
      }
      case "ArrowRight":
        if (!active) return go(cell);
        return go(moveActive(cell, 0, 1));
      case "ArrowLeft":
        if (!active) return go(cell);
        return go(moveActive(cell, 0, -1));
      case "Home":
        return go({ rowId: cell.rowId, propertyId: properties[0].id });
      case "End":
        return go({ rowId: cell.rowId, propertyId: properties[properties.length - 1].id });
      case "Tab": {
        if (!active) return go(cell);
        const next = moveActive(cell, 0, e.shiftKey ? -1 : 1, true);
        return go(next); // at the very ends, let Tab leave the grid
      }
      case "Enter":
      case "F2":
        if (!active) return go(cell);
        e.preventDefault();
        return startEdit(cell);
      case " ": {
        const p = propertyById.get(cell.propertyId);
        if (p && getCellType(p.type).mode === "toggle" && canEdit) {
          e.preventDefault();
          startEdit(cell);
        }
        return;
      }
      case "Escape":
        if (selected.size) setSelected(new Set());
        else setActive(null);
        return;
      case "Delete":
      case "Backspace": {
        if (!canEdit || !active) return;
        e.preventDefault();
        const row = rows[rowIndexById.get(cell.rowId) ?? -1];
        if (row && row.cells[cell.propertyId] !== undefined) {
          onCellCommit(row.id, cell.propertyId, null);
        }
        return;
      }
      default: {
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && canEdit && active) {
          const p = propertyById.get(cell.propertyId);
          if (p && getCellType(p.type).acceptsTyping) {
            e.preventDefault();
            startEdit(cell, e.key);
          }
        }
      }
    }
  };

  // ---- selection ---------------------------------------------------------

  const toggleRow = useCallback((rowId: string) => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const allSelected = rows.length > 0 && selected.size === rows.length;
  const someSelected = selected.size > 0 && !allSelected;

  // ---- column resize -----------------------------------------------------

  const startResize = (e: React.PointerEvent, property: TableProperty, startWidth: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    let latest = startWidth;
    setResizingId(property.id);
    const move = (ev: PointerEvent) => {
      latest = clampWidth(startWidth + (ev.clientX - startX));
      setLive((l) => ({ ...l, [property.id]: latest }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setResizingId(null);
      setLive((l) => {
        const { [property.id]: _drop, ...rest } = l;
        return rest;
      });
      if (latest !== startWidth) onWidthsChange({ ...widths, [property.id]: latest });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // ---- stable per-row callbacks -----------------------------------------

  const latest = useRef({ startEdit, commit, cancel, select, toggleRow, onOpenRow, active });
  latest.current = { startEdit, commit, cancel, select, toggleRow, onOpenRow, active };
  const cb = useMemo(
    () => ({
      onCellClick: (cell: ActiveCell) => {
        const cur = latest.current.active;
        if (cur && cur.rowId === cell.rowId && cur.propertyId === cell.propertyId) {
          latest.current.startEdit(cell);
        } else {
          latest.current.select(cell);
        }
      },
      onCellDoubleClick: (cell: ActiveCell) => latest.current.startEdit(cell),
      onStartEdit: (cell: ActiveCell) => latest.current.startEdit(cell),
      onCommit: (cell: ActiveCell, v: CellValue | null, nav?: CommitNav) =>
        latest.current.commit(cell, v, nav),
      onCancel: () => latest.current.cancel(),
      onToggle: (id: string) => latest.current.toggleRow(id),
      onOpen: (id: string) => latest.current.onOpenRow(id),
    }),
    [],
  );

  useLayoutEffect(() => {
    // Re-measure after wrap changes so row heights follow the content.
    virtualizer.measure();
  }, [wrap, virtualizer, layout.totalWidth]);

  const header = (
    <div
      className={classes.headerRow}
      style={{ width: Math.max(layout.totalWidth, 0) + 56 }}
      role="row"
    >
      {canEdit && (
        <div
          className={`${classes.headerCell} ${classes.checkCell}`}
          style={{ width: CHECK_WIDTH, position: "sticky", left: 0, zIndex: 5, justifyContent: "center", padding: 0 }}
          role="columnheader"
        >
          <Checkbox
            size="xs"
            aria-label={t("Select all rows")}
            checked={allSelected}
            indeterminate={someSelected}
            disabled={rows.length === 0}
            onChange={() =>
              setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))
            }
          />
        </div>
      )}
      {renderItems.map((item, itemIndex) => {
        if ("gap" in item) return <div key={`gap-${itemIndex}`} style={{ width: item.gap, flex: "none" }} />;
        const { property, width } = item.col;
        const Icon = iconForType(property.type);
        return (
          <div
            key={property.id}
            role="columnheader"
            aria-label={property.name}
            className={`${classes.headerCell} ${property.isPrimary ? classes.titleCell : ""}`}
            style={{
              width,
              ...(property.isPrimary ? { left: checkWidth, zIndex: 5 } : {}),
            }}
          >
            {renderHeaderMenu(
              property,
              <button type="button" className={classes.headerButton} aria-label={t("Column {{name}}", { name: property.name })}>
                <Icon size={14} style={{ flex: "none", opacity: 0.7 }} />
                <span className={classes.headerName}>{property.name}</span>
              </button>,
            )}
            <div
              className={`${classes.resizer} ${resizingId === property.id ? classes.resizing : ""}`}
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Resize {{name}}", { name: property.name })}
              onPointerDown={(e) => startResize(e, property, width)}
              onDoubleClick={() => {
                const { [property.id]: _drop, ...rest } = widths;
                onWidthsChange(rest);
              }}
            />
          </div>
        );
      })}
      {addColumn && (
        <div className={classes.headerCell} style={{ width: 56, justifyContent: "center", padding: 0 }}>
          {addColumn}
        </div>
      )}
    </div>
  );

  const showSkeleton = (index: number) => index >= rows.length;

  return (
    <div className={`${classes.gridWrap} ${embedded ? classes.embedded : ""}`}>
      <div
        ref={scrollRef}
        className={classes.scroll}
        role="grid"
        aria-label={t("Database")}
        aria-rowcount={count}
        aria-colcount={properties.length}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={updateRange}
        data-testid="table-grid"
      >
        {header}
        {rows.length === 0 && emptyState && (
          <div style={{ position: "sticky", left: 0, width: "100%", maxWidth: "100%" }}>{emptyState}</div>
        )}
        <div
          style={{
            height: virtualizer.getTotalSize(),
            width: layout.totalWidth + 56,
            position: "relative",
          }}
        >
          {items.map((vi) => {
            const row = rows[vi.index];
            return (
              <div
                key={row ? row.id : `skeleton-${vi.index}`}
                data-index={vi.index}
                ref={wrap ? virtualizer.measureElement : undefined}
                className={classes.row}
                style={{
                  transform: `translateY(${vi.start}px)`,
                  width: layout.totalWidth,
                  ...(wrap ? { minHeight: ROW_HEIGHT } : { height: ROW_HEIGHT }),
                }}
              >
                {showSkeleton(vi.index) || !row ? (
                  <SkeletonRow layout={layout} checkWidth={checkWidth} />
                ) : (
                  <GridRow
                    row={row}
                    items={renderItems}
                    checkWidth={checkWidth}
                    canEdit={canEdit}
                    wrap={wrap}
                    selected={selected.has(row.id)}
                    activePropertyId={active?.rowId === row.id ? active.propertyId : null}
                    editing={editing?.rowId === row.id ? editing : null}
                    cb={cb}
                  />
                )}
              </div>
            );
          })}
        </div>
        {canEdit && (
          <button type="button" className={classes.newRow} onClick={onAddRow}>
            <IconPlus size={14} style={{ marginRight: 6 }} />
            {t("New row")}
          </button>
        )}
      </div>

      {canEdit && selected.size > 0 && (
        <div className={classes.selectionBar} role="toolbar" aria-label={t("Selected rows")}>
          <Text size="sm">{t("{{count}} selected", { count: selected.size })}</Text>
          <Button
            size="compact-sm"
            color="red"
            variant="light"
            leftSection={<IconTrash size={14} />}
            onClick={() => {
              onDeleteRows([...selected]);
              setSelected(new Set());
            }}
          >
            {t("Delete")}
          </Button>
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label={t("Clear selection")}
            onClick={() => setSelected(new Set())}
          >
            <IconX size={16} />
          </ActionIcon>
        </div>
      )}

      <div className={classes.footer}>
        <span>{countLabel}</span>
        {isFetchingMore && <span>{t("Loading more rows")}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function SkeletonRow({ layout, checkWidth }: { layout: Layout; checkWidth: number }) {
  return (
    <>
      {checkWidth > 0 && <div className={classes.cell} style={{ width: checkWidth, position: "sticky", left: 0 }} />}
      {layout.cols.map(({ property, width }) => (
        <div key={property.id} className={classes.cell} style={{ width }}>
          <div className={classes.skeletonCell} />
        </div>
      ))}
    </>
  );
}

interface RowCallbacks {
  onCellClick: (cell: ActiveCell) => void;
  onCellDoubleClick: (cell: ActiveCell) => void;
  onStartEdit: (cell: ActiveCell) => void;
  onCommit: (cell: ActiveCell, v: CellValue | null, nav?: CommitNav) => void;
  onCancel: () => void;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
}

interface GridRowProps {
  row: TableRow;
  items: RenderItem[];
  checkWidth: number;
  canEdit: boolean;
  wrap: boolean;
  selected: boolean;
  activePropertyId: string | null;
  editing: EditState | null;
  cb: RowCallbacks;
}

const GridRow = memo(function GridRow({
  row,
  items,
  checkWidth,
  canEdit,
  wrap,
  selected,
  activePropertyId,
  editing,
  cb,
}: GridRowProps) {
  const { t } = useTranslation();
  return (
    <>
      {canEdit && (
        <div
          className={`${classes.cell} ${classes.checkCell} ${selected ? classes.rowSelected : ""}`}
          style={{ width: checkWidth, cursor: "pointer" }}
          role="gridcell"
          // The whole cell is the tap target, not just the small box.
          onClick={() => cb.onToggle(row.id)}
        >
          <Checkbox
            size="xs"
            aria-label={t("Select row")}
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={() => cb.onToggle(row.id)}
          />
        </div>
      )}
      {items.map((item, itemIndex) => {
        if ("gap" in item) return <div key={`gap-${itemIndex}`} style={{ width: item.gap, flex: "none" }} />;
        const { property, width } = item.col;
        const isActive = activePropertyId === property.id;
        const isEditing = editing?.propertyId === property.id;
        const cell = { rowId: row.id, propertyId: property.id };
        return (
          <div
            key={property.id}
            role="gridcell"
            aria-selected={isActive || undefined}
            data-row-id={row.id}
            data-prop-id={property.id}
            className={[
              classes.cell,
              property.isPrimary ? classes.titleCell : "",
              wrap ? classes.cellWrap : "",
              isActive ? classes.cellActive : "",
              isEditing ? classes.cellEditing : "",
            ].join(" ")}
            style={{ width, ...(property.isPrimary ? { left: checkWidth } : {}) }}
            onClick={() => cb.onCellClick(cell)}
            onDoubleClick={() => cb.onCellDoubleClick(cell)}
          >
            <EditableCell
              property={property}
              value={row.cells[property.id]}
              canEdit={canEdit}
              editing={isEditing}
              wrap={wrap}
              initialText={editing?.initialText}
              onStartEdit={() => cb.onStartEdit(cell)}
              onCommit={(v, nav) => cb.onCommit(cell, v, nav)}
              onCancel={cb.onCancel}
            />
            {property.isPrimary && !isEditing && (
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                className={classes.openButton}
                aria-label={t("Open row")}
                onClick={(e) => {
                  e.stopPropagation();
                  cb.onOpen(row.id);
                }}
              >
                <IconArrowsDiagonal size={14} />
              </ActionIcon>
            )}
          </div>
        );
      })}
    </>
  );
});
