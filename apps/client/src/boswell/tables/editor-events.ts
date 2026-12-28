// BoswellOS databases (AGPL-3.0).
// Keeps the page editor out of the way when a database is embedded inline:
// typing, arrow keys and pointer drags inside the grid belong to the grid.
export const TABLE_ROOT_ATTR = "data-boswell-table";

export function isTablesEvent(event: Event): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  return target.closest(`[${TABLE_ROOT_ATTR}]`) !== null;
}
