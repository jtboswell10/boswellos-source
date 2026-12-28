// BoswellOS databases (AGPL-3.0).
// Shared types and limits for the databases ("tables") feature.

export const COLUMN_TYPES = [
  'text',
  'number',
  'checkbox',
  'date',
  'select',
  'multiSelect',
  'url',
  'email',
  'phone',
  'page',
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export const OPTION_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
] as const;
export type OptionColor = (typeof OPTION_COLORS)[number];

export const NUMBER_FORMATS = ['plain', 'comma', 'currency', 'percent'] as const;

export interface SelectOption {
  id: string;
  name: string;
  color: OptionColor;
}

export type TypeOptions = Record<string, any>;

/** The parts of a property the pure modules (validation, SQL builder) need. */
export interface PropertyLike {
  id: string;
  name: string;
  type: ColumnType;
  typeOptions: TypeOptions;
  /** A column of a type this version does not know: shown as text, never written. */
  readOnly?: boolean;
}

export type CellMap = Record<string, unknown>;

export interface PropertyDto {
  id: string;
  pageId: string;
  name: string;
  type: ColumnType;
  position: string;
  isPrimary: boolean;
  typeOptions: TypeOptions;
}

export interface ViewConfig {
  filter?: FilterGroup | null;
  sorts?: SortRule[];
  hidden?: string[];
  order?: string[];
  widths?: Record<string, number>;
  wrap?: boolean;
  /** Board views: the select column whose options are the board's columns. */
  groupBy?: string;
}

export const VIEW_TYPES = ['table', 'board'] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

export interface FilterCondition {
  propertyId: string;
  operator: string;
  value?: unknown;
}
export interface FilterGroup {
  op: 'and' | 'or';
  conditions: (FilterCondition | FilterGroup)[];
}
export interface SortRule {
  propertyId: string;
  direction: 'asc' | 'desc';
}

export interface ViewDto {
  id: string;
  pageId: string;
  name: string;
  type: ViewType;
  position: string;
  config: ViewConfig;
}

export interface RowDto {
  id: string;
  pageId: string;
  cells: CellMap;
  position: string;
  rowPage: { id: string; slugId: string; title: string | null; icon: string | null } | null;
  createdAt: string;
  updatedAt: string;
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
  properties: PropertyDto[];
  views: ViewDto[];
  rowCount: number;
  canEdit: boolean;
}

export const LIMITS = {
  maxRowsPerCall: 1000,
  maxQueryLimit: 1000,
  defaultQueryLimit: 200,
  maxProperties: 100,
  maxViews: 50,
  maxOptions: 200,
  maxNameLength: 100,
  maxTextLength: 20000,
  maxFilterConditions: 30,
  maxFilterDepth: 2,
  maxSorts: 3,
  maxSearchLength: 200,
  maxListItems: 200,
  maxFilterListValues: 100,
};

export const PROPERTY_ID_RE = /^[a-z0-9]{6,16}$/;
