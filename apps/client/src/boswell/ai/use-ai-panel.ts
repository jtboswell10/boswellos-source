// BoswellOS AI panel (AGPL-3.0). Open/close the panel from anywhere.
import { useAtom, useSetAtom } from "jotai";
import { useCallback } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { extractPageSlugId } from "@/lib";
import { usePageQuery } from "@/features/page/queries/page-query.ts";
import {
  aiPageContextAtom,
  aiPanelOpenAtom,
  aiPendingPromptAtom,
} from "./ai-atoms";

/** The page the person is looking at, if any. */
export function useCurrentPage() {
  const location = useLocation();
  const match = matchPath("/s/:spaceSlug/p/:pageSlug", location.pathname);
  const slugId = match?.params.pageSlug
    ? extractPageSlugId(match.params.pageSlug)
    : undefined;
  const { data: page } = usePageQuery({ pageId: slugId });
  return slugId && page ? { pageId: page.id, title: page.title || "Untitled" } : null;
}

export function useAiPanel() {
  const [isOpen, setOpen] = useAtom(aiPanelOpenAtom);
  const setPageContext = useSetAtom(aiPageContextAtom);
  const setPending = useSetAtom(aiPendingPromptAtom);
  const currentPage = useCurrentPage();

  const open = useCallback(
    (opts?: { withPage?: boolean; quickAction?: "summarize" }) => {
      const withPage = opts?.withPage ?? true;
      setPageContext(withPage ? currentPage : null);
      if (opts?.quickAction) {
        setPending({ message: "", quickAction: opts.quickAction });
      }
      setOpen(true);
    },
    [currentPage, setOpen, setPageContext, setPending],
  );

  const close = useCallback(() => setOpen(false), [setOpen]);
  const toggle = useCallback(() => (isOpen ? close() : open()), [isOpen, open, close]);

  return { isOpen, open, close, toggle, currentPage };
}
