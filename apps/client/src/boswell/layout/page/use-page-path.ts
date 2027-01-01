// BoswellOS layout (AGPL-3.0). Where the open page sits inside its space.
import { useMemo } from "react";
import { useAtomValue } from "jotai";
import { useParams } from "react-router-dom";
import {
  usePageBreadcrumbsQuery,
  usePageQuery,
} from "@/features/page/queries/page-query.ts";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom.ts";
import { findBreadcrumbPath } from "@/features/page/tree/utils";
import { extractPageSlugId } from "@/lib";

export type PathPage = {
  id: string;
  slugId: string;
  name: string;
  icon?: string | null;
  isBase?: boolean;
};

/**
 * The open page and the pages above it, topmost first. The menu's tree answers
 * at once when it holds the page; otherwise the server is asked.
 */
export function usePagePath(): PathPage[] {
  const { pageSlug } = useParams();
  const { data: page } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const tree = useAtomValue(treeDataAtom);

  const inTree = useMemo(
    () => (page && tree?.length ? findBreadcrumbPath(tree, page.id) : null),
    [page?.id, tree],
  );
  const ask = !!page?.parentPageId && !inTree;
  const { data: asked, isLoading } = usePageBreadcrumbsQuery(ask ? page.id : "");

  return useMemo(() => {
    if (!page) return [];
    if (inTree) return inTree;
    // Wait for the pages above, so the path doesn't jump when they arrive.
    if (ask && isLoading) return [];
    const above = (ask ? (asked ?? []) : [])
      .filter((item) => item?.id && item.id !== page.id)
      .map((item) => ({
        id: item.id,
        slugId: item.slugId,
        name: item.title,
        icon: item.icon,
        isBase: item.isBase,
      }));
    return [
      ...above,
      {
        id: page.id,
        slugId: page.slugId,
        name: page.title,
        icon: page.icon,
        isBase: page.isBase,
      },
    ];
  }, [page, inTree, ask, asked, isLoading]);
}
