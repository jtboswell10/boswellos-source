// BoswellOS databases (AGPL-3.0).
import type { PropertyType, SelectOption } from "../types";

/** Case and spacing insensitive form of a column name. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** True when name collides with another column. `ignore` is the column's own current name. */
export function isNameTaken(
  name: string,
  existingNames: string[],
  ignore?: string,
): boolean {
  const n = normalizeName(name);
  if (!n) return false;
  const own = ignore === undefined ? null : normalizeName(ignore);
  return existingNames.some((e) => {
    const x = normalizeName(e);
    return x === n && x !== own;
  });
}

export function hasOptions(type: PropertyType): boolean {
  return type === "select" || type === "multiSelect";
}

/** Moves an item one step; returns the same array when it cannot move. */
export function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= items.length || to < 0 || to >= items.length) return items;
  const next = items.slice();
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
}

export function sameOptionList(a: SelectOption[], b: SelectOption[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
