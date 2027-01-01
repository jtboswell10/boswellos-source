import { Link } from "react-router-dom";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { ActionIcon, rem } from "@mantine/core";
import {
  IconChevronDown,
  IconPlus,
  IconPointFilled,
} from "@tabler/icons-react";

import EmojiPicker from "@/components/ui/emoji-picker.tsx";
import { DefaultPageIcon } from "@/components/common/page-list-icon";
import { buildPageUrl } from "@/features/page/page.utils.ts";
import { getPageTitle } from "@/features/page/page.utils";
import { usePagePrefetch } from "@/features/page/hooks/use-page-prefetch";
import {
  useUpdatePageMutation,
  fetchAllAncestorChildren,
} from "@/features/page/queries/page-query.ts";
import { useQueryEmit } from "@/features/websocket/use-query-emit.ts";
import { mobileSidebarAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { useToggleSidebar } from "@/components/layouts/global/hooks/hooks/use-toggle-sidebar.ts";

import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom.ts";
import { treeModel } from "@/features/page/tree/model/tree-model";
import { useTreeMutation } from "@/features/page/tree/hooks/use-tree-mutation.ts";
import type { SpaceTreeNode } from "@/features/page/tree/types.ts";
import type { RenderRowProps } from "./doc-tree";
import { NodeMenu } from "./space-tree-node-menu";
import { TemplatePicker } from "@/boswell/templates/template-picker";
import { useSpaceSlug } from "@/boswell/layout/page/use-space-slug";
import classes from "@/features/page/tree/styles/tree.module.css";
import { updateTreeNodeIcon } from "@/features/page/tree/utils/utils.ts";

type SpaceTreeRowProps = RenderRowProps<SpaceTreeNode> & {
  readOnly: boolean;
  /** Saves looking it up; the menu shows pages of several spaces. */
  spaceSlug?: string;
  onPagePress: (id: string) => void;
  onPageClick: (id: string, pathname: string) => void;
};

function isPageActivation(event: React.MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
    event.target instanceof Element &&
    event.currentTarget.contains(event.target) &&
    !event.target.closest("button, [data-page-action]")
  );
}

export function SpaceTreeRow({
  node,
  isOpen,
  hasChildren,
  toggleOpen,
  rowRef,
  tabIndex,
  treeItemProps,
  readOnly,
  spaceSlug: knownSpaceSlug,
  onPagePress,
  onPageClick,
}: SpaceTreeRowProps) {
  const { t } = useTranslation();
  const spaceSlug = useSpaceSlug(node.spaceId, knownSpaceSlug);
  const [menuOpened, setMenuOpened] = useState(false);
  const updatePageMutation = useUpdatePageMutation();
  const [, setTreeData] = useAtom(treeDataAtom);
  const emit = useQueryEmit();
  const { prefetch: prefetchPage, cancel: cancelPagePrefetch } =
    usePagePrefetch();
  const [mobileSidebarOpened] = useAtom(mobileSidebarAtom);
  const toggleMobileSidebar = useToggleSidebar(mobileSidebarAtom);

  const canEdit = !readOnly && node.canEdit !== false;
  const pageUrl = buildPageUrl(spaceSlug, node.slugId, node.name);

  const handleUpdateNodeIcon = (nodeId: string, newIcon: string | null) => {
    setTreeData((prev) =>
      updateTreeNodeIcon(prev, nodeId, newIcon),
    );
  };

  const handleEmojiIconClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleEmojiSelect = (emoji: { native: string }) => {
    handleUpdateNodeIcon(node.id, emoji.native);
    updatePageMutation
      .mutateAsync({ pageId: node.id, icon: emoji.native })
      .then((data) => {
        setTimeout(() => {
          emit({
            operation: "updateOne",
            spaceId: node.spaceId,
            entity: ["pages"],
            id: node.id,
            payload: { icon: emoji.native, parentPageId: data.parentPageId },
          });
        }, 50);
      });
  };

  const handleRemoveEmoji = () => {
    handleUpdateNodeIcon(node.id, null);
    updatePageMutation.mutateAsync({ pageId: node.id, icon: null });

    setTimeout(() => {
      emit({
        operation: "updateOne",
        spaceId: node.spaceId,
        entity: ["pages"],
        id: node.id,
        payload: { icon: null },
      });
    }, 50);
  };

  const handleLoadChildren = async () => {
    if (!node.hasChildren) return;
    try {
      const childrenTree = await fetchAllAncestorChildren({
        pageId: node.id,
        spaceId: node.spaceId,
      });
      setTreeData((prev) =>
        treeModel.appendChildren(prev, node.id, childrenTree),
      );
    } catch (error) {
      console.error("Failed to fetch children:", error);
    }
  };

  const createChild = useCreateChild({
    node,
    isOpen,
    hasChildren,
    spaceSlug,
    onToggle: toggleOpen,
    onExpandTree: handleLoadChildren,
  });
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);

  return (
    <>
    <Link
      ref={rowRef as React.Ref<HTMLAnchorElement>}
      to={pageUrl}
      className={classes.node}
      tabIndex={tabIndex}
      {...treeItemProps}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && isPageActivation(event)) {
          onPagePress(node.id);
        }
      }}
      onClick={(event) => {
        if (isPageActivation(event)) {
          onPageClick(node.id, event.currentTarget.pathname);
          if (mobileSidebarOpened) toggleMobileSidebar();
        }
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          setMenuOpened(true);
        }
      }}
      onMouseEnter={() => prefetchPage(node.id)}
      onMouseLeave={cancelPagePrefetch}
    >
      <PageArrow
        isOpen={isOpen}
        hasChildren={hasChildren}
        onToggle={toggleOpen}
      />

      <div data-page-action onClick={handleEmojiIconClick} style={{ marginRight: "4px" }}>
        <EmojiPicker
          onEmojiSelect={handleEmojiSelect}
          icon={node.icon || <DefaultPageIcon isBase={node.isBase} />}
          readOnly={!canEdit}
          removeEmojiAction={handleRemoveEmoji}
          actionIconProps={{ tabIndex: -1 }}
        />
      </div>

      <span className={classes.text}>{getPageTitle(node.name, node.isBase, t)}</span>

      <div
        data-page-action
        className={classes.actions}
        onKeyDown={(event) => {
          // The tree reads Space as "open this page".
          if (event.key === " ") event.stopPropagation();
        }}
      >
        <NodeMenu
          node={node}
          canEdit={canEdit}
          spaceSlug={spaceSlug}
          tabIndex={tabIndex}
          opened={menuOpened}
          onOpenedChange={setMenuOpened}
          onCreateDatabase={() => createChild({ database: true })}
          onCreateFromTemplate={() => setTemplatePickerOpen(true)}
        />

        {canEdit && (
          <CreateNode
            node={node}
            tabIndex={tabIndex}
            createChild={createChild}
          />
        )}
      </div>
    </Link>
    {templatePickerOpen && (
      <TemplatePicker
        opened={templatePickerOpen}
        onClose={() => setTemplatePickerOpen(false)}
        spaceId={node.spaceId}
        onUse={(template) => createChild({ templateId: template.id })}
      />
    )}
    </>
  );
}

interface PageArrowProps {
  isOpen: boolean;
  hasChildren: boolean;
  onToggle: () => void;
}

function PageArrow({ isOpen, hasChildren, onToggle }: PageArrowProps) {
  const { t } = useTranslation();

  if (!hasChildren) {
    return (
      <span
        aria-hidden
        className={`${classes.actionIcon} ${classes.arrowSlot}`}
      >
        <IconPointFilled size={8} />
      </span>
    );
  }

  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      className={`${classes.actionIcon} ${classes.arrowSlot}`}
      aria-label={isOpen ? t("Collapse") : t("Expand")}
      aria-expanded={isOpen}
      tabIndex={-1}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <IconChevronDown className={classes.chevron} stroke={2} size={18} />
    </ActionIcon>
  );
}

interface CreateChildProps {
  node: SpaceTreeNode;
  isOpen: boolean;
  hasChildren: boolean;
  spaceSlug?: string;
  onToggle: () => void;
  onExpandTree: () => Promise<void> | void;
}

/**
 * Create a page (or a database) under a node. Expands and lazy-loads the
 * node's children first, so the new child lands in the right place.
 */
function useCreateChild({
  node,
  isOpen,
  hasChildren,
  spaceSlug,
  onToggle,
  onExpandTree,
}: CreateChildProps) {
  const { handleCreate } = useTreeMutation(node.spaceId);
  return async (opts?: { database?: boolean; templateId?: string }) => {
    if (node.hasChildren && !hasChildren) {
      // Expand and lazy-load before creating a child. handleCreate reads the
      // latest tree imperatively (via useStore) so we no longer need a
      // setTimeout to wait for React to rerun the closure with fresh data.
      if (!isOpen) onToggle();
      await onExpandTree();
    } else if (!isOpen) {
      onToggle();
    }
    return handleCreate(node.id, { ...opts, spaceSlug });
  };
}

interface CreateNodeProps {
  node: SpaceTreeNode;
  tabIndex: number;
  createChild: ReturnType<typeof useCreateChild>;
}

function CreateNode({ node, tabIndex, createChild }: CreateNodeProps) {
  const { t } = useTranslation();

  async function handleClickCreate() {
    await createChild();
  }

  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      className={classes.actionIcon}
      aria-label={t("Create subpage of {{name}}", { name: node.name || t("untitled") })}
      tabIndex={tabIndex}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        handleClickCreate();
      }}
    >
      <IconPlus style={{ width: rem(20), height: rem(20) }} stroke={2} />
    </ActionIcon>
  );
}
