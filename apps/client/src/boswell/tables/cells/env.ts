// BoswellOS databases (AGPL-3.0).
import { createContext, useContext } from "react";
import type { CellValue, SelectOption, TableProperty } from "../types";

/** What a cell needs from the database it lives in. */
export interface CellEnv {
  canEdit: boolean;
  /** Add an option to a select column and return it (null if it could not be made). */
  createOption: (property: TableProperty, name: string) => Promise<SelectOption | null>;
  spaceId?: string;
}

export const CellEnvContext = createContext<CellEnv>({
  canEdit: false,
  createOption: async () => null,
});

export const useCellEnv = () => useContext(CellEnvContext);

/** How an editor tells its cell it is done. `nav` moves the active cell afterwards. */
export type CommitNav = "right" | "left" | "down" | null;

export interface DisplayProps {
  property: TableProperty;
  value: CellValue | undefined;
  wrap: boolean;
  /** Present only when the person can edit; link cells show a pencil that calls it. */
  onEdit?: () => void;
}

export interface EditorProps {
  property: TableProperty;
  value: CellValue | undefined;
  /** A character typed on a selected cell, which starts the edit and seeds the box. */
  initialText?: string;
  onCommit: (value: CellValue | null, nav?: CommitNav) => void;
  onCancel: () => void;
}
