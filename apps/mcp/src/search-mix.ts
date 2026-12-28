// BoswellOS connectors (AGPL-3.0).
// Pick `limit` search results so file and row hits are not cut off by a full
// page of page hits: up to a third of the limit is kept for them when there are
// any, the rest goes to pages, and any room left over is filled from either.
// The server's order is kept.
export function mixSearchItems<T extends { kind?: string }>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  const isExtra = (i: T) => i.kind === 'attachment' || i.kind === 'row';
  const extras = items.filter(isExtra);
  if (extras.length === 0) return items.slice(0, limit);
  const reserve = Math.min(extras.length, Math.max(1, Math.floor(limit / 3)));
  const pages = items.filter((i) => !isExtra(i));
  const chosen = new Set<T>(extras.slice(0, reserve));
  for (const p of pages) if (chosen.size < limit) chosen.add(p);
  for (const e of extras) if (chosen.size < limit) chosen.add(e);
  return items.filter((i) => chosen.has(i));
}
