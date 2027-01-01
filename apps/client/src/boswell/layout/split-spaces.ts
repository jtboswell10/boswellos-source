// BoswellOS layout (AGPL-3.0).
import type { LayoutPrefs } from "./layout-api";

type SpaceLike = { id: string; name: string; isPersonal?: boolean };

/** With this many spaces or fewer, nobody needs a "More spaces" group. */
export const SHOW_ALL_LIMIT = 6;
const SUGGESTED_COUNT = 4;

export interface SplitSpaces<T> {
  /** In the menu, in order. */
  main: T[];
  /** Under "More spaces (n)". */
  more: T[];
  /** Left out of the menu; only on the All spaces page. */
  hidden: T[];
}

export function splitSpaces<T extends SpaceLike>(
  spaces: T[],
  prefs: Pick<LayoutPrefs, "pinned" | "hidden" | "suggested"> | undefined,
): SplitSpaces<T> {
  const hiddenIds = new Set(prefs?.hidden ?? []);
  const hidden = spaces.filter((s) => hiddenIds.has(s.id));
  const visible = spaces.filter((s) => !hiddenIds.has(s.id));
  const byId = new Map(visible.map((s) => [s.id, s]));
  const pick = (ids: string[]) =>
    [...new Set(ids)].map((id) => byId.get(id)).filter((s): s is T => !!s);

  let main: T[];
  if (prefs?.pinned) {
    main = pick(prefs.pinned);
  } else {
    const personal = visible.filter((s) => s.isPersonal).map((s) => s.id);
    if (visible.length <= SHOW_ALL_LIMIT) {
      const rest = visible.filter((s) => !s.isPersonal).map((s) => s.id);
      main = pick([...rest, ...personal]);
    } else {
      const busiest = (prefs?.suggested ?? []).filter((id) => !personal.includes(id));
      main = pick([...busiest.slice(0, SUGGESTED_COUNT), ...personal]);
      // Nothing to go on yet: a short list beats an empty menu.
      if (main.length <= personal.length) {
        const first = visible.filter((s) => !s.isPersonal).slice(0, SUGGESTED_COUNT);
        main = pick([...first.map((s) => s.id), ...personal]);
      }
    }
  }
  const mainIds = new Set(main.map((s) => s.id));
  return { main, more: visible.filter((s) => !mainIds.has(s.id)), hidden };
}
