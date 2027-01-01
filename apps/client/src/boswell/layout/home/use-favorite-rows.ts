// BoswellOS layout (AGPL-3.0). Favorite pages, ready for a list.
import { useMemo } from "react";
import { useFavoritesQuery } from "@/features/favorite/queries/favorite-query";
import type { IFavorite } from "@/features/favorite/types/favorite.types";
import { useMenuSpaces } from "@/boswell/layout/use-layout";
import type { PageRow } from "./page-rows";

type SpaceLike = { id: string; slug: string; name: string };

export function toFavoriteRows(favorites: IFavorite[], spaces: SpaceLike[]): PageRow[] {
  return favorites.flatMap(({ id, page, space }) =>
    page
      ? [
          {
            key: id,
            pageId: page.id,
            slugId: page.slugId,
            title: page.title,
            icon: page.icon,
            isBase: page.isBase,
            space: space ?? spaces.find((s) => s.id === page.spaceId),
          },
        ]
      : [],
  );
}

export function useFavoriteRows(spaceId?: string) {
  const query = useFavoritesQuery("page", spaceId);
  const { all } = useMenuSpaces();
  const rows = useMemo(
    () => toFavoriteRows(query.data?.pages.flatMap((p) => p.items) ?? [], all),
    [query.data, all],
  );
  return { query, rows };
}

export function useFavoriteSpaces() {
  const query = useFavoritesQuery("space");
  const spaces = useMemo(
    () =>
      (query.data?.pages.flatMap((p) => p.items) ?? []).flatMap((f) =>
        f.space ? [f.space] : [],
      ),
    [query.data],
  );
  return { query, spaces };
}
