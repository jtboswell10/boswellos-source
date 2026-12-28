// BoswellOS databases (AGPL-3.0).
// The active view and its settings. When the person can edit, every change is
// saved to the view (optimistically). Read-only visitors get the same controls
// working on a local copy, so they can look at the data their own way.
import { useCallback, useMemo, useRef, useState } from "react";
import { useUpdateView } from "./queries";
import type { TableView, ViewConfig } from "./types";

export function useViewConfig(pageId: string, views: TableView[], canEdit: boolean) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [local, setLocal] = useState<Record<string, ViewConfig>>({});
  const updateView = useUpdateView(pageId);

  const view = useMemo(
    () => views.find((v) => v.id === activeId) ?? views[0],
    [views, activeId],
  );

  // If the active view is gone (deleted, or not in a stale answer), `view` falls
  // back to the first one. The remembered id is kept, so it applies again if the
  // view is back in the list.

  const config: ViewConfig = useMemo(
    () => (canEdit ? view?.config ?? {} : { ...(view?.config ?? {}), ...(local[view?.id ?? ""] ?? {}) }),
    [canEdit, view, local],
  );

  const latest = useRef({ config, view, canEdit });
  latest.current = { config, view, canEdit };

  const patch = useCallback(
    (change: Partial<ViewConfig>) => {
      const { config: cur, view: v, canEdit: edit } = latest.current;
      if (!v) return;
      const next: ViewConfig = { ...cur, ...change };
      // Keep what we remember in step so two quick changes do not undo each other.
      latest.current = { ...latest.current, config: next };
      if (edit) updateView.mutate({ viewId: v.id, config: next });
      else setLocal((l) => ({ ...l, [v.id]: { ...(l[v.id] ?? {}), ...change } }));
    },
    [updateView],
  );

  return { view, config, patch, setActiveId, updateView };
}
