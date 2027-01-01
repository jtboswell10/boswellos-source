import { useCallback } from "react";
import { useAtom, useStore } from "jotai";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom.ts";
import { treeModel } from "@/features/page/tree/model/tree-model";
import type { DropOp } from "@/features/page/tree/model/tree-model.types";
import {
  spaceRoots,
  updateSpaceRoots,
} from "@/features/page/tree/utils/utils.ts";
import { dropOpToMovePayload } from "./drop-op-to-move-payload";
import { useSpaceSlug } from "@/boswell/layout/page/use-space-slug";
import { SpaceTreeNode } from "@/features/page/tree/types.ts";
import { IPage } from "@/features/page/types/page.types.ts";
import {
  useCreatePageMutation,
  invalidateOnCreatePage,
  useRemovePageMutation,
  useMovePageMutation,
  useUpdatePageMutation,
  updateCacheOnMovePage,
} from "@/features/page/queries/page-query.ts";
import { buildPageUrl } from "@/features/page/page.utils.ts";
import { getSpaceUrl } from "@/lib/config.ts";
import { useQueryEmit } from "@/features/websocket/use-query-emit.ts";
import { getPageById } from "@/features/page/services/page-service.ts";
import { tablesApi, tablesErrorMessage } from "@/boswell/tables/api";
import { templatesApi, templateErrorMessage } from "@/boswell/templates/templates-api";

export type UseTreeMutation = {
  handleMove: (sourceId: string, op: DropOp) => Promise<void>;
  /** With `templateId` the page is made from that template. Resolves false when that fails. */
  handleCreate: (
    parentId: string | null,
    opts?: { database?: boolean; templateId?: string; spaceSlug?: string },
  ) => Promise<boolean | void>;
  handleRename: (id: string, name: string) => Promise<void>;
  handleDelete: (id: string) => Promise<void>;
};

export function useTreeMutation(spaceId: string): UseTreeMutation {
  const { t } = useTranslation();
  const [, setData] = useAtom(treeDataAtom);
  // `store` reads the *current* treeDataAtom imperatively in handlers — avoids
  // stale-closure issues when the caller updates the tree (e.g. lazy-load
  // children) and then immediately invokes a handler.
  const store = useStore();
  const createPageMutation = useCreatePageMutation();
  const updatePageMutation = useUpdatePageMutation();
  const removePageMutation = useRemovePageMutation(spaceId);
  const movePageMutation = useMovePageMutation();
  const navigate = useNavigate();
  const { pageSlug, spaceSlug: routeSlug } = useParams();
  // The space these pages live in; the address may be another one.
  const spaceSlug = useSpaceSlug(spaceId) ?? routeSlug;
  const emit = useQueryEmit();

  const handleMove = useCallback(
    async (sourceId: string, op: DropOp) => {
      const before = spaceRoots(store.get(treeDataAtom), spaceId);
      const { tree: after, result } = treeModel.move(before, sourceId, op);
      if (after === before) return;

      const payload = dropOpToMovePayload(before, sourceId, op);
      const source = treeModel.find(before, sourceId) as SpaceTreeNode | null;
      if (!source) return;
      const oldParentId = source.parentPageId ?? null;

      // optimistic apply with the new position from the payload
      let optimistic = treeModel.update(after, sourceId, {
        position: payload.position,
        parentPageId: payload.parentPageId,
      } as Partial<SpaceTreeNode>);

      // If the old parent has no children left, mark hasChildren: false so the
      // chevron disappears. Without this, the empty parent keeps rendering an
      // expand toggle that fetches zero rows on click.
      if (oldParentId) {
        const oldParent = treeModel.find(optimistic, oldParentId);
        if (!oldParent?.children?.length) {
          optimistic = treeModel.update(optimistic, oldParentId, {
            hasChildren: false,
          } as Partial<SpaceTreeNode>);
        }
      }

      // For make-child onto a previously-childless target: flip hasChildren on
      // so the new parent shows its chevron.
      if (op.kind === "make-child") {
        optimistic = treeModel.update(optimistic, op.targetId, {
          hasChildren: true,
        } as Partial<SpaceTreeNode>);
      }

      setData((prev) => updateSpaceRoots(prev, spaceId, () => optimistic));

      try {
        await movePageMutation.mutateAsync(payload);
      } catch {
        setData((prev) => updateSpaceRoots(prev, spaceId, () => before));
        notifications.show({
          message: t("Failed to move page"),
          color: "red",
        });
        return;
      }

      const pageData: Partial<IPage> = {
        id: source.id,
        slugId: source.slugId,
        title: source.name,
        icon: source.icon,
        position: payload.position,
        spaceId: source.spaceId,
        parentPageId: payload.parentPageId,
        hasChildren: source.hasChildren,
      };

      updateCacheOnMovePage(
        spaceId,
        sourceId,
        oldParentId,
        payload.parentPageId,
        pageData,
      );

      setTimeout(() => {
        emit({
          operation: "moveTreeNode",
          spaceId: spaceId,
          payload: {
            id: sourceId,
            parentId: payload.parentPageId,
            oldParentId,
            index: result.index,
            position: payload.position,
            pageData,
          },
        });
      }, 50);
    },
    [setData, store, movePageMutation, spaceId, emit, t],
  );

  const handleCreate = useCallback(
    async (
      parentId: string | null,
      opts?: { database?: boolean; templateId?: string; spaceSlug?: string },
    ) => {
      const payload: { spaceId: string; parentPageId?: string } = { spaceId };
      if (parentId) payload.parentPageId = parentId;

      let createdPage: IPage;
      if (opts?.database) {
        // A new database: the server makes the page, we then read it back so
        // the tree gets the same fields (position, slug) a new page has.
        try {
          const info = await tablesApi.create(payload);
          createdPage = await getPageById({ pageId: info.page.id });
          invalidateOnCreatePage(createdPage);
        } catch (err) {
          notifications.show({
            message: tablesErrorMessage(err, t("Could not create the database")),
            color: "red",
          });
          return;
        }
      } else if (opts?.templateId) {
        // A page made from a template arrives with its title, icon and content.
        try {
          createdPage = await templatesApi.use({
            templateId: opts.templateId,
            spaceId,
            parentPageId: parentId ?? undefined,
          });
          invalidateOnCreatePage(createdPage);
        } catch (err) {
          notifications.show({
            message: templateErrorMessage(
              err,
              t("Could not make a page from this template"),
            ),
            color: "red",
          });
          return false;
        }
      } else {
        try {
          createdPage = await createPageMutation.mutateAsync(payload);
        } catch {
          throw new Error("Failed to create page");
        }
      }

      const newNode: SpaceTreeNode = {
        id: createdPage.id,
        slugId: createdPage.slugId,
        name: opts?.database || opts?.templateId ? createdPage.title ?? "" : "",
        ...(opts?.templateId && createdPage.icon ? { icon: createdPage.icon } : {}),
        position: createdPage.position,
        spaceId: createdPage.spaceId,
        parentPageId: createdPage.parentPageId,
        hasChildren: false,
        ...(opts?.database ? { isBase: true } : {}),
        children: [],
      };

      // Read latest tree at call time. Without this, callers that mutate the
      // tree (e.g. lazy-load children on expand) immediately before calling
      // handleCreate hit a stale closure and compute lastIndex against the
      // pre-load tree, requiring a setTimeout-based wait at the call site.
      const current = spaceRoots(store.get(treeDataAtom), spaceId);
      let lastIndex: number;
      if (parentId === null) {
        lastIndex = current.length;
      } else {
        const parent = treeModel.find(current, parentId);
        lastIndex = parent?.children?.length ?? 0;
      }

      setData((prev) =>
        updateSpaceRoots(prev, spaceId, (roots) =>
          treeModel.insert(roots, parentId, newNode, lastIndex),
        ),
      );

      setTimeout(() => {
        emit({
          operation: "addTreeNode",
          spaceId,
          payload: {
            parentId,
            index: lastIndex,
            data: newNode,
          },
        });
      }, 50);

      const pageUrl = buildPageUrl(
        opts?.spaceSlug ?? spaceSlug,
        createdPage.slugId,
        createdPage.title,
      );
      navigate(pageUrl);
      return true;
    },
    [spaceId, createPageMutation, setData, store, emit, navigate, spaceSlug],
  );

  const handleRename = useCallback(
    async (id: string, name: string) => {
      setData((prev) =>
        treeModel.update(prev, id, { name } as Partial<SpaceTreeNode>),
      );
      try {
        await updatePageMutation.mutateAsync({ pageId: id, title: name });
      } catch (error) {
        console.error("Error updating page title:", error);
      }
    },
    [updatePageMutation, setData],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      const tree = store.get(treeDataAtom);
      const node = treeModel.find(tree, id) as SpaceTreeNode | null;
      const parentPageId = node?.parentPageId ?? null;
      const parentNode = parentPageId
        ? (treeModel.find(tree, parentPageId) as SpaceTreeNode | null)
        : null;
      try {
        await removePageMutation.mutateAsync(id);
        setData((prev) => {
          let next = treeModel.remove(prev, id);
          // If the parent has no children left, mark hasChildren: false so the
          // chevron disappears. Without this, the empty parent keeps rendering an
          // expand toggle that fetches zero rows on click.
          if (parentPageId) {
            const parent = treeModel.find(next, parentPageId);
            if (!parent?.children?.length) {
              next = treeModel.update(next, parentPageId, {
                hasChildren: false,
              } as Partial<SpaceTreeNode>);
            }
          }
          return next;
        });

        if (
          node &&
          pageSlug &&
          (node.slugId === pageSlug.split("-")[1] ||
            isPageInNode(node, pageSlug.split("-")[1]))
        ) {
          navigate(
            parentNode
              ? buildPageUrl(spaceSlug, parentNode.slugId, parentNode.name)
              : getSpaceUrl(spaceSlug),
          );
        }

        setTimeout(() => {
          if (!node) return;
          emit({
            operation: "deleteTreeNode",
            spaceId,
            payload: { node },
          });
        }, 50);
      } catch (error) {
        console.error("Failed to delete page:", error);
      }
    },
    [removePageMutation, setData, store, pageSlug, navigate, spaceSlug, emit, spaceId],
  );

  return { handleMove, handleCreate, handleRename, handleDelete };
}

function isPageInNode(node: SpaceTreeNode, pageSlug: string): boolean {
  if (node.slugId === pageSlug) return true;
  if (!node.children) return false;
  for (const child of node.children) {
    if (isPageInNode(child, pageSlug)) return true;
  }
  return false;
}
