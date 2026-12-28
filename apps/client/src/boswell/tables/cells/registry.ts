// BoswellOS databases (AGPL-3.0).
// Cell types are looked up by name, so a new column type is one new entry here
// (plus its display and editor), not a change to the grid.
import type { ComponentType } from "react";
import type { PropertyType } from "../types";
import type { DisplayProps, EditorProps } from "./env";
import {
  CheckboxDisplay,
  DateDisplay,
  LinkDisplay,
  MultiSelectDisplay,
  NumberDisplay,
  PageDisplay,
  SelectDisplay,
  TextDisplay,
} from "./displays";
import { DateEditor, InlineEditor, PageEditor, SelectEditor } from "./editors";

export interface CellType {
  /**
   * inline: the editor replaces the display in the cell.
   * popover: the display stays and the editor opens as a panel under the cell.
   * toggle: no editor, a click flips the value (checkbox).
   */
  mode: "inline" | "popover" | "toggle";
  Display: ComponentType<DisplayProps>;
  Editor?: ComponentType<EditorProps>;
  /** A typed character on a selected cell starts an edit. */
  acceptsTyping: boolean;
}

const registry: Record<string, CellType> = {
  text: { mode: "inline", Display: TextDisplay, Editor: InlineEditor, acceptsTyping: true },
  number: { mode: "inline", Display: NumberDisplay, Editor: InlineEditor, acceptsTyping: true },
  url: { mode: "inline", Display: LinkDisplay, Editor: InlineEditor, acceptsTyping: true },
  email: { mode: "inline", Display: LinkDisplay, Editor: InlineEditor, acceptsTyping: true },
  phone: { mode: "inline", Display: LinkDisplay, Editor: InlineEditor, acceptsTyping: true },
  checkbox: { mode: "toggle", Display: CheckboxDisplay, acceptsTyping: false },
  date: { mode: "popover", Display: DateDisplay, Editor: DateEditor, acceptsTyping: false },
  select: { mode: "popover", Display: SelectDisplay, Editor: SelectEditor, acceptsTyping: true },
  multiSelect: {
    mode: "popover",
    Display: MultiSelectDisplay,
    Editor: SelectEditor,
    acceptsTyping: true,
  },
  page: { mode: "popover", Display: PageDisplay, Editor: PageEditor, acceptsTyping: true },
};

/** Unknown (later-phase) types fall back to showing their raw text. */
export function getCellType(type: PropertyType | string): CellType {
  return registry[type] ?? { mode: "inline", Display: TextDisplay, acceptsTyping: false };
}

export function registerCellType(type: string, def: CellType) {
  registry[type] = def;
}
