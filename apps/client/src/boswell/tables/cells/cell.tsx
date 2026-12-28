// BoswellOS databases (AGPL-3.0).
// One cell: shows the value, and when `editing` swaps in the editor for its
// type. Used by the grid and by the row panel, so both behave the same.
import { useCallback } from "react";
import type { CellValue, TableProperty } from "../types";
import { cleanCellValue } from "./format";
import { getCellType } from "./registry";
import type { CommitNav } from "./env";

export interface EditableCellProps {
  property: TableProperty;
  value: CellValue | undefined;
  canEdit: boolean;
  editing: boolean;
  wrap: boolean;
  initialText?: string;
  onStartEdit: () => void;
  onCommit: (value: CellValue | null, nav?: CommitNav) => void;
  onCancel: () => void;
}

export function EditableCell({
  property,
  value,
  canEdit,
  editing,
  wrap,
  initialText,
  onStartEdit,
  onCommit,
  onCancel,
}: EditableCellProps) {
  const type = getCellType(property.type);
  const { Display, Editor } = type;

  const commit = useCallback(
    (raw: CellValue | null, nav?: CommitNav) => {
      onCommit(cleanCellValue(property.type, raw), nav);
    },
    [onCommit, property.type],
  );

  if (type.mode === "toggle") {
    return (
      <div
        data-cell-toggle
        onClick={(e) => {
          if (!canEdit) return;
          e.stopPropagation();
          commit(value === true ? null : true);
        }}
        // Fills the cell, so the whole cell is the tap target and not just the small box.
        style={{ display: "flex", flex: 1, alignSelf: "stretch", alignItems: "center", cursor: canEdit ? "pointer" : "default" }}
      >
        <Display property={property} value={value} wrap={wrap} />
      </div>
    );
  }

  if (editing && canEdit && Editor) {
    if (type.mode === "inline") {
      return (
        <Editor
          property={property}
          value={value}
          initialText={initialText}
          onCommit={commit}
          onCancel={onCancel}
        />
      );
    }
    return (
      <>
        <Display property={property} value={value} wrap={wrap} />
        <Editor
          property={property}
          value={value}
          initialText={initialText}
          onCommit={commit}
          onCancel={onCancel}
        />
      </>
    );
  }

  return (
    <Display
      property={property}
      value={value}
      wrap={wrap}
      onEdit={canEdit && Editor ? onStartEdit : undefined}
    />
  );
}
