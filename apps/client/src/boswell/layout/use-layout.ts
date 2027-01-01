// BoswellOS layout (AGPL-3.0). What the menu, Home and the page header share.
import { useMemo } from "react";
import { useMediaQuery } from "@mantine/hooks";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useGetSpacesQuery } from "@/features/space/queries/space-query.ts";
import { layoutApi, type LayoutPrefs, type UpdateLayoutInput } from "./layout-api";
import { splitSpaces } from "./split-spaces";

export const layoutKey = ["layout-prefs"] as const;
/** Same breakpoint as the app shell's `sm`. */
export const PHONE_QUERY = "(max-width: 47.99em)";
const ALL_SPACES = { limit: 100 };

export function useIsPhone() {
  return !!useMediaQuery(PHONE_QUERY, undefined, { getInitialValueInEffect: false });
}

export function useLayoutPrefs(enabled = true) {
  return useQuery<LayoutPrefs>({
    queryKey: layoutKey,
    queryFn: layoutApi.get,
    enabled,
    staleTime: 60 * 1000,
  });
}

/** Shows the change at once and puts it back if the server says no. */
export function useUpdateLayout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateLayoutInput) => layoutApi.update(input),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: layoutKey });
      const before = client.getQueryData<LayoutPrefs>(layoutKey);
      if (before) client.setQueryData<LayoutPrefs>(layoutKey, { ...before, ...input });
      return { before };
    },
    onError: (_e, _input, ctx) => {
      if (ctx?.before) client.setQueryData(layoutKey, ctx.before);
    },
    onSuccess: (prefs) => client.setQueryData(layoutKey, prefs),
  });
}

/** Workspace admins only; the server checks. */
export function useSetStartPage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (pageId: string | null) => layoutApi.setStartPage(pageId),
    onSuccess: (prefs) => client.setQueryData(layoutKey, prefs),
  });
}

/** The person's spaces, already sorted into menu, "More spaces" and hidden. */
export function useMenuSpaces() {
  const spaces = useGetSpacesQuery(ALL_SPACES);
  const prefs = useLayoutPrefs();
  const items = spaces.data?.items;
  const split = useMemo(() => splitSpaces(items ?? [], prefs.data), [items, prefs.data]);
  return {
    ...split,
    all: items ?? [],
    // Prefs failing must not take the menu away: the defaults still work.
    isLoading: spaces.isLoading || prefs.isLoading,
    isError: spaces.isError,
  };
}
