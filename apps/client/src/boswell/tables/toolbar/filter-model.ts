// BoswellOS databases (AGPL-3.0).
// Pure filter helpers for the toolbar. No React in here.
import type {
  FilterCondition,
  FilterGroup,
  FilterOperator,
  PropertyType,
  TableProperty,
} from "../types";

export const MAX_CONDITIONS = 30;

const TEXT_OPS: FilterOperator[] = [
  "is",
  "isNot",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "isEmpty",
  "isNotEmpty",
];

const OPERATORS_BY_TYPE: Record<PropertyType, FilterOperator[]> = {
  text: TEXT_OPS,
  url: TEXT_OPS,
  email: TEXT_OPS,
  phone: TEXT_OPS,
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"],
  checkbox: ["isChecked", "isNotChecked"],
  date: ["is", "before", "after", "onOrBefore", "onOrAfter", "isEmpty", "isNotEmpty"],
  select: ["is", "isNot", "anyOf", "noneOf", "isEmpty", "isNotEmpty"],
  multiSelect: ["contains", "notContains", "anyOf", "noneOf", "isEmpty", "isNotEmpty"],
  page: ["isEmpty", "isNotEmpty"],
};

export function operatorsFor(type: PropertyType): FilterOperator[] {
  return [...(OPERATORS_BY_TYPE[type] ?? [])];
}

const OPERATOR_LABELS: Record<FilterOperator, string> = {
  is: "is",
  isNot: "is not",
  contains: "contains",
  notContains: "does not contain",
  startsWith: "starts with",
  endsWith: "ends with",
  isEmpty: "is empty",
  isNotEmpty: "is not empty",
  eq: "equals",
  neq: "does not equal",
  gt: "is greater than",
  gte: "is greater than or equal to",
  lt: "is less than",
  lte: "is less than or equal to",
  isChecked: "is checked",
  isNotChecked: "is not checked",
  before: "is before",
  after: "is after",
  onOrBefore: "is on or before",
  onOrAfter: "is on or after",
  anyOf: "is any of",
  noneOf: "is none of",
};

export function operatorLabel(operator: FilterOperator): string {
  return OPERATOR_LABELS[operator] ?? operator;
}

export type ValueKind = "none" | "text" | "number" | "date" | "option" | "options";

const VALUELESS: FilterOperator[] = ["isEmpty", "isNotEmpty", "isChecked", "isNotChecked"];

export function isValueless(operator: FilterOperator): boolean {
  return VALUELESS.includes(operator);
}

/** Which kind of value input a type and operator pair needs. */
export function valueKind(type: PropertyType, operator: FilterOperator): ValueKind {
  if (isValueless(operator)) return "none";
  switch (type) {
    case "number":
      return "number";
    case "date":
      return "date";
    case "select":
    case "multiSelect":
      return operator === "anyOf" || operator === "noneOf" ? "options" : "option";
    case "checkbox":
    case "page":
      return "none";
    default:
      return "text";
  }
}

export function isGroup(item: FilterCondition | FilterGroup): item is FilterGroup {
  return "conditions" in item;
}

export function countConditions(filter: FilterGroup | null | undefined): number {
  if (!filter) return 0;
  let n = 0;
  for (const item of filter.conditions) {
    n += isGroup(item) ? countConditions(item) : 1;
  }
  return n;
}

export function emptyGroup(op: "and" | "or" = "and"): FilterGroup {
  return { op, conditions: [] };
}

/** A fresh condition for a column, with its first operator and no value. */
export function defaultCondition(property: TableProperty): FilterCondition {
  const operator = operatorsFor(property.type)[0] ?? "isEmpty";
  return { propertyId: property.id, operator };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function optionIds(property: TableProperty): Set<string> {
  return new Set((property.typeOptions?.options ?? []).map((o) => o.id));
}

/** True when the condition can be sent: its column exists, the operator fits it and the value is filled in. */
export function isConditionComplete(
  condition: FilterCondition,
  property: TableProperty | undefined,
): boolean {
  if (!property || property.id !== condition.propertyId) return false;
  if (!operatorsFor(property.type).includes(condition.operator)) return false;
  const v = condition.value;
  switch (valueKind(property.type, condition.operator)) {
    case "none":
      return true;
    case "text":
      return typeof v === "string" && v.trim() !== "";
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "date":
      return typeof v === "string" && DATE_RE.test(v);
    case "option":
      return typeof v === "string" && optionIds(property).has(v);
    case "options": {
      if (!Array.isArray(v)) return false;
      const ids = optionIds(property);
      return v.some((id) => ids.has(id));
    }
  }
}

function cleanCondition(
  condition: FilterCondition,
  property: TableProperty,
): FilterCondition {
  const kind = valueKind(property.type, condition.operator);
  const base = { propertyId: condition.propertyId, operator: condition.operator };
  if (kind === "none") return base;
  if (kind === "options" && Array.isArray(condition.value)) {
    const ids = optionIds(property);
    return { ...base, value: condition.value.filter((id) => ids.has(id)) };
  }
  return { ...base, value: condition.value };
}

/**
 * Turns a draft into something that is safe to send: incomplete rows and rows
 * whose column is gone are left out, empty groups vanish, and a group with
 * nothing left becomes null.
 */
export function pruneFilter(
  draft: FilterGroup | null | undefined,
  properties: TableProperty[],
): FilterGroup | null {
  if (!draft) return null;
  const byId = new Map(properties.map((p) => [p.id, p]));
  const walk = (group: FilterGroup): FilterGroup | null => {
    const conditions: (FilterCondition | FilterGroup)[] = [];
    for (const item of group.conditions) {
      if (isGroup(item)) {
        const inner = walk(item);
        if (inner) conditions.push(inner);
      } else {
        const property = byId.get(item.propertyId);
        if (property && isConditionComplete(item, property)) {
          conditions.push(cleanCondition(item, property));
        }
      }
    }
    return conditions.length ? { op: group.op, conditions } : null;
  };
  return walk(draft);
}

/** Drops conditions whose column no longer exists (keeps incomplete rows of existing columns). */
export function dropMissingColumns(
  filter: FilterGroup | null | undefined,
  properties: TableProperty[],
): FilterGroup | null {
  if (!filter) return null;
  const ids = new Set(properties.map((p) => p.id));
  const walk = (group: FilterGroup): FilterGroup | null => {
    const conditions: (FilterCondition | FilterGroup)[] = [];
    for (const item of group.conditions) {
      if (isGroup(item)) {
        const inner = walk(item);
        if (inner) conditions.push(inner);
      } else if (ids.has(item.propertyId)) {
        conditions.push(item);
      }
    }
    return conditions.length ? { op: group.op, conditions } : null;
  };
  return walk(filter);
}

/** Changes the column of a condition: operator and value reset, because they belong to the old type. */
export function withProperty(
  condition: FilterCondition,
  property: TableProperty,
): FilterCondition {
  if (condition.propertyId === property.id) return condition;
  return defaultCondition(property);
}

/** Changes the operator, keeping the value only when the kind of input is the same. */
export function withOperator(
  condition: FilterCondition,
  property: TableProperty,
  operator: FilterOperator,
): FilterCondition {
  const before = valueKind(property.type, condition.operator);
  const after = valueKind(property.type, operator);
  if (before === after && after !== "none") {
    return { ...condition, operator };
  }
  return { propertyId: condition.propertyId, operator };
}

/** Deep structural equality for the small JSON shapes used here. */
export function sameFilter(a: FilterGroup | null, b: FilterGroup | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Applies fn to the group found by following nested-group indexes from the root. */
export function updateGroupAt(
  root: FilterGroup,
  path: number[],
  fn: (group: FilterGroup) => FilterGroup,
): FilterGroup {
  if (path.length === 0) return fn(root);
  const [head, ...rest] = path;
  const child = root.conditions[head];
  if (!child || !isGroup(child)) return root;
  const conditions = root.conditions.slice();
  conditions[head] = updateGroupAt(child, rest, fn);
  return { ...root, conditions };
}
