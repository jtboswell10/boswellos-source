// BoswellOS layout (AGPL-3.0).
export type GroupKey = "main" | "more" | "hidden";
export type Groups = Record<GroupKey, string[]>;

export function groupOf(groups: Groups, id: string): GroupKey | undefined {
  return (["main", "more", "hidden"] as const).find((key) => groups[key].includes(id));
}

/** Puts `id` in `to`, before `beforeId`, or last when that isn't there. */
export function moveSpace(
  groups: Groups,
  id: string,
  to: GroupKey,
  beforeId: string | null = null,
): Groups {
  if (beforeId === id || !groupOf(groups, id)) return groups;
  const without = (list: string[]) => list.filter((other) => other !== id);
  const next: Groups = {
    main: without(groups.main),
    more: without(groups.more),
    hidden: without(groups.hidden),
  };
  const at = beforeId ? next[to].indexOf(beforeId) : -1;
  next[to].splice(at < 0 ? next[to].length : at, 0, id);
  return next;
}

/** One place up (-1) or down (1) in the menu. */
export function stepSpace(groups: Groups, id: string, step: -1 | 1): Groups {
  const from = groups.main.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= groups.main.length) return groups;
  const main = [...groups.main];
  [main[from], main[to]] = [main[to], main[from]];
  return { ...groups, main };
}
