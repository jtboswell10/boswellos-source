// BoswellOS databases (AGPL-3.0).
// Shared client types and the seam between the grid and the toolbar.
// Wire shapes mirror docs/boswell/tables-contract.md.
import type { ComponentType, ReactNode } from "react";

export const PROPERTY_TYPES = [
  "text",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "url",
  "email",
  "phone",
  "page",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const OPTION_COLORS = [
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "indigo",
  "purple",
  "pink",
] as const;
export type OptionColor = (typeof OPTION_COLORS)[number];

export interface SelectOption {
  id: string;
  name: string;
  color: OptionColor;
}

export interface PropertyTypeOptions {
  options?: SelectOption[];
  format?: "plain" | "comma" | "currency" | "percent";
  includeTime?: boolean;
}

export interface TableProperty {
  id: string;
  pageId: string;
  name: string;
  type: PropertyType;
  position: string;
  isPrimary: boolean;
  typeOptions: PropertyTypeOptions | null;
}

export interface DateValue {
  start: string;
  end?: string;
}
export interface PageValue {
  pageId: string;
}
export type CellValue =
  | string
  | number
  | boolean
  | string[]
  | DateValue
  | PageValue;
export type CellPatch = Record<string, CellValue | null>;

export interface RowPageRef {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
}

export interface TableRow {
  id: string;
  pageId: string;
  cells: Record<string, CellValue>;
  position: string;
  rowPage: RowPageRef | null;
  createdAt: string;
  updatedAt: string;
}

export type FilterOperator =
  | "is"
  | "isNot"
  | "contains"
  | "notContains"
  | "startsWith"
  | "endsWith"
  | "isEmpty"
  | "isNotEmpty"
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "isChecked"
  | "isNotChecked"
  | "before"
  | "after"
  | "onOrBefore"
  | "onOrAfter"
  | "anyOf"
  | "noneOf";

export interface FilterCondition {
  propertyId: string;
  operator: FilterOperator;
  value?: string | number | string[];
}
export interface FilterGroup {
  op: "and" | "or";
  conditions: (FilterCondition | FilterGroup)[];
}
export interface SortRule {
  propertyId: string; // a property id, or "createdAt" / "updatedAt"
  direction: "asc" | "desc";
}

export interface ViewConfig {
  filter?: FilterGroup | null;
  sorts?: SortRule[];
  hidden?: string[];
  order?: string[];
  widths?: Record<string, number>;
  wrap?: boolean;
  /** Board views: the id of the select column the columns are made from. */
  groupBy?: string;
}
export interface TableView {
  id: string;
  pageId: string;
  name: string;
  type: "table" | "board";
  position: string;
  config: ViewConfig;
}

export interface TableInfo {
  page: {
    id: string;
    slugId: string;
    title: string | null;
    icon: string | null;
    spaceId: string;
    parentPageId: string | null;
    deletedAt: string | null;
  };
  properties: TableProperty[];
  views: TableView[];
  rowCount: number;
  canEdit: boolean;
}

export interface RowsPage {
  items: TableRow[];
  total: number;
  offset: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// Toolbar seam. The toolbar lane implements these in ./toolbar and exports
// them from ./toolbar/index.ts under the names below. All are controlled.
// ---------------------------------------------------------------------------

export interface ViewTabsProps {
  views: TableView[];
  activeViewId: string;
  canEdit: boolean;
  onSelect: (viewId: string) => void;
  onCreate: (name: string, type: TableView["type"]) => void;
  onRename: (viewId: string, name: string) => void;
  onDelete: (viewId: string) => void;
}

export interface FilterButtonProps {
  properties: TableProperty[];
  value: FilterGroup | null;
  onChange: (value: FilterGroup | null) => void;
  disabled?: boolean;
  /** Bump this number to open the builder from outside (the column menu's Filter). */
  openRequest?: number;
}

export interface SortButtonProps {
  properties: TableProperty[];
  value: SortRule[];
  onChange: (value: SortRule[]) => void;
  disabled?: boolean;
}

export interface FieldsButtonProps {
  properties: TableProperty[]; // in base order
  hidden: string[];
  order: string[];
  onChange: (next: { hidden: string[]; order: string[] }) => void;
  disabled?: boolean;
}

export interface SearchBoxProps {
  value: string;
  onChange: (value: string) => void; // debounced by the toolbar
}

export interface NewPropertyInput {
  name: string;
  type: PropertyType;
  typeOptions?: PropertyTypeOptions;
}

export interface AddPropertyButtonProps {
  existingNames: string[];
  onAdd: (input: NewPropertyInput) => void;
}

// Rendered by the grid inside each column header (a menu target is supplied
// as children).
export interface PropertyMenuProps {
  property: TableProperty;
  canEdit: boolean;
  existingNames: string[];
  children: ReactNode;
  onRename: (name: string) => void;
  onChangeType: (type: PropertyType, typeOptions?: PropertyTypeOptions) => void;
  onEditOptions: (options: SelectOption[]) => void;
  onSetFormat: (typeOptions: PropertyTypeOptions) => void;
  onSort: (direction: "asc" | "desc") => void;
  onFilter: () => void;
  onHide: () => void;
  onDelete: () => void; // the toolbar asks for confirmation first
}

export interface SelectOptionsEditorProps {
  options: SelectOption[];
  onChange: (options: SelectOption[]) => void;
}

export interface ToolbarExports {
  ViewTabs: ComponentType<ViewTabsProps>;
  FilterButton: ComponentType<FilterButtonProps>;
  SortButton: ComponentType<SortButtonProps>;
  FieldsButton: ComponentType<FieldsButtonProps>;
  SearchBox: ComponentType<SearchBoxProps>;
  AddPropertyButton: ComponentType<AddPropertyButtonProps>;
  PropertyMenu: ComponentType<PropertyMenuProps>;
  SelectOptionsEditor: ComponentType<SelectOptionsEditorProps>;
  // Pure helpers the grid may use.
  operatorsFor: (type: PropertyType) => FilterOperator[];
  operatorLabel: (operator: FilterOperator) => string;
  newOptionId: () => string;
  countConditions: (filter: FilterGroup | null) => number;
}
