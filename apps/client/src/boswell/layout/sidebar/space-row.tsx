// BoswellOS layout (AGPL-3.0). A space in the menu; its pages open under its name.
import { useId, useState, type MouseEvent } from "react";
import { ActionIcon, Badge, Text } from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconPlus, IconWorld } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import SpaceTree from "@/features/page/tree/components/space-tree.tsx";
import { useTreeMutation } from "@/features/page/tree/hooks/use-tree-mutation.ts";
import { SpaceAvatar } from "@/features/space/components/space-avatar";
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from "@/features/space/permissions/permissions.type.ts";
import { useSpaceAbility } from "@/features/space/permissions/use-space-ability.ts";
import {
  prefetchSpace,
  useGetSpaceBySlugQuery,
} from "@/features/space/queries/space-query.ts";
import type { ISpace } from "@/features/space/types/space.types";
import { getSpaceUrl, isBetaPublicSpaces } from "@/lib/config.ts";
import { SpaceRole } from "@/lib/types.ts";
import { SpaceMenu } from "./space-menu";
import classes from "./sidebar.module.css";

interface SpaceRowProps {
  space: ISpace;
  opened: boolean;
  /** The space's own page is on screen. */
  active: boolean;
  onOpenChange: (id: string, open: boolean) => void;
  onNavigate?: () => void;
  scrollElement: HTMLElement | null;
}

/** A plain click on a link, not one that opens a new tab or a button inside a row. */
function followsLink(event: MouseEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  // Menus opened from a row are elsewhere in the page but bubble through React.
  if (!event.currentTarget.contains(target)) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  return !!target.closest("a[href]") && !target.closest("button, [data-page-action]");
}

export function SpaceRow({
  space,
  opened,
  active,
  onOpenChange,
  onNavigate,
  scrollElement,
}: SpaceRowProps) {
  const { t } = useTranslation();
  const pagesId = useId();
  const { data: details, isError } = useGetSpaceBySlugQuery(opened ? space.slug : undefined);
  const permissions = details?.membership?.permissions;
  const ability = useSpaceAbility(permissions);
  const role = space.membership?.role;
  const canCreate = permissions
    ? ability.can(SpaceCaslAction.Manage, SpaceCaslSubject.Page)
    : !space.archivedAt && (role === SpaceRole.ADMIN || role === SpaceRole.WRITER);

  return (
    <li className={classes.space}>
      <div className={classes.spaceRow} data-active={active || undefined}>
        <Link
          to={getSpaceUrl(space.slug)}
          className={classes.spaceLink}
          aria-current={active ? "page" : undefined}
          onMouseEnter={() => prefetchSpace(space.slug, space.id)}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            onOpenChange(space.id, true);
            onNavigate?.();
          }}
        >
          <SpaceAvatar name={space.name} logo={space.logo} />
          <span className={classes.label}>{space.name}</span>
          {isBetaPublicSpaces() && space.isPublished && (
            <IconWorld
              size={14}
              className={classes.mark}
              role="img"
              aria-label={t("Anyone on the web can see this")}
            />
          )}
          {space.archivedAt && (
            <Badge size="xs" variant="light" color="gray" className={classes.mark}>
              {t("Archived")}
            </Badge>
          )}
        </Link>
        <ActionIcon
          variant="subtle"
          color="gray"
          className={classes.caret}
          aria-expanded={opened}
          aria-controls={opened ? pagesId : undefined}
          aria-label={
            opened
              ? t("Hide pages in {{name}}", { name: space.name })
              : t("Show pages in {{name}}", { name: space.name })
          }
          onClick={() => onOpenChange(space.id, !opened)}
        >
          {opened ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        </ActionIcon>
        {canCreate && <AddPageButton space={space} onNavigate={onNavigate} />}
        <SpaceMenu space={space} onNavigate={onNavigate} />
      </div>

      {opened && (
        <div
          id={pagesId}
          className={classes.pages}
          onClick={(event) => {
            if (followsLink(event)) onNavigate?.();
          }}
        >
          {isError ? (
            <Text size="xs" c="dimmed" py="xs" px="sm">
              {t("These pages can't be shown right now.")}
            </Text>
          ) : (
            <SpaceTree
              spaceId={space.id}
              spaceSlug={space.slug}
              readOnly={!permissions || !canCreate}
              scrollElement={scrollElement}
            />
          )}
        </div>
      )}
    </li>
  );
}

// Its own component: creating listens to every open tree, which would redraw the row.
function AddPageButton({ space, onNavigate }: Pick<SpaceRowProps, "space" | "onNavigate">) {
  const { t } = useTranslation();
  const { handleCreate } = useTreeMutation(space.id);
  const [busy, setBusy] = useState(false);

  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      className={classes.action}
      aria-label={t("Add a page in {{name}}", { name: space.name })}
      aria-disabled={busy || undefined}
      onClick={async (event) => {
        if (busy) return;
        // The new page takes the focus for its title.
        event.currentTarget.blur();
        setBusy(true);
        try {
          await handleCreate(null, { spaceSlug: space.slug });
          onNavigate?.();
        } catch {
          // the request already told the person
        } finally {
          setBusy(false);
        }
      }}
    >
      <IconPlus size={16} />
    </ActionIcon>
  );
}
