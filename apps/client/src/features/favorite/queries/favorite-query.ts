import { useMemo } from "react";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import {
  infiniteQueryOptions,
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  addFavorite,
  removeFavorite,
  getFavorites,
  getFavoriteIds,
  ToggleFavoriteParams,
} from "../services/favorite-service";
import { FavoriteType } from "../types/favorite.types";
import { queryClient as appQueryClient } from "@/main.tsx";

const favoritesQuery = (type?: FavoriteType, spaceId?: string) =>
  infiniteQueryOptions({
    queryKey: ["favorites", type, spaceId],
    queryFn: ({ pageParam }) =>
      getFavorites({ type, spaceId, cursor: pageParam, limit: 15 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.meta.hasNextPage ? lastPage.meta.nextCursor : undefined,
    refetchOnMount: true,
  });

export function useFavoritesQuery(type?: FavoriteType, spaceId?: string) {
  return useInfiniteQuery(favoritesQuery(type, spaceId));
}

export function prefetchFavorites(type?: FavoriteType, spaceId?: string) {
  void appQueryClient.prefetchInfiniteQuery(favoritesQuery(type, spaceId));
}

export function useFavoriteIds(type: FavoriteType, spaceId?: string): Set<string> {
  const { data } = useQuery({
    queryKey: ["favorite-ids", type, spaceId],
    queryFn: () => getFavoriteIds(type, spaceId),
    refetchOnMount: true,
  });

  const items = data?.items;
  return useMemo(() => new Set(items ?? []), [items]);
}

function getEntityId(variables: ToggleFavoriteParams): string | undefined {
  if (variables.type === "page") return variables.pageId;
  if (variables.type === "space") return variables.spaceId;
  if (variables.type === "template") return variables.templateId;
  return undefined;
}

type FavoriteIds = { items: string[]; meta: any };

/** Stars change at once, everywhere, and change back if the server says no. */
function useToggleFavorite(
  save: (params: ToggleFavoriteParams) => Promise<void>,
  change: (ids: string[], id: string) => string[],
) {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  const patch = (
    variables: ToggleFavoriteParams,
    update: (ids: string[], id: string) => string[],
  ) => {
    const entityId = getEntityId(variables);
    if (!entityId) return;
    queryClient.setQueriesData<FavoriteIds>(
      { queryKey: ["favorite-ids", variables.type] },
      (old) => old && { ...old, items: update(old.items, entityId) },
    );
  };

  return useMutation({
    mutationFn: save,
    onMutate: async (variables: ToggleFavoriteParams) => {
      const queryKey = ["favorite-ids", variables.type];
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueriesData<FavoriteIds>({ queryKey });
      patch(variables, change);
      return { before };
    },
    onError: (_error, _variables, context) => {
      context?.before.forEach(([key, data]) =>
        queryClient.setQueryData(key, data),
      );
      notifications.show({
        message: t("That didn't save. Please try again."),
        color: "red",
      });
    },
    onSuccess: (_result, variables) => {
      // Again: a list that loaded meanwhile may hold the old answer.
      patch(variables, change);
      queryClient.invalidateQueries({
        queryKey: ["favorites", variables.type],
      });
    },
  });
}

const withId = (ids: string[], id: string) =>
  ids.includes(id) ? ids : [...ids, id];
const withoutId = (ids: string[], id: string) =>
  ids.filter((item) => item !== id);

export function useAddFavoriteMutation() {
  return useToggleFavorite(addFavorite, withId);
}

export function useRemoveFavoriteMutation() {
  return useToggleFavorite(removeFavorite, withoutId);
}
