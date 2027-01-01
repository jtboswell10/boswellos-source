// BoswellOS layout (AGPL-3.0). The "..." on a space in the menu.
import { useState } from "react";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import {
  IconArrowDown,
  IconDots,
  IconEye,
  IconEyeOff,
  IconFileExport,
  IconSettings,
  IconStar,
  IconStarFilled,
  IconTemplate,
  IconTrash,
  IconUsers,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useExportDisabled } from "@/ee/security/hooks/use-export-disabled.ts";
import ExportModal from "@/components/common/export-modal";
import {
  useAddFavoriteMutation,
  useFavoriteIds,
  useRemoveFavoriteMutation,
} from "@/features/favorite/queries/favorite-query";
import PageImportModal from "@/features/page/components/page-import-modal.tsx";
import SpaceSettingsModal from "@/features/space/components/settings-modal.tsx";
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from "@/features/space/permissions/permissions.type.ts";
import { useSpaceAbility } from "@/features/space/permissions/use-space-ability.ts";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import {
  useSpaceWatchStatusQuery,
  useUnwatchSpaceMutation,
  useWatchSpaceMutation,
} from "@/features/space/queries/space-watcher-query.ts";
import type { ISpace } from "@/features/space/types/space.types";
import classes from "./sidebar.module.css";

type Panel = "import" | "export" | "settings";

interface SpaceMenuProps {
  space: Pick<ISpace, "id" | "name" | "slug">;
  onNavigate?: () => void;
}

export function SpaceMenu({ space, onNavigate }: SpaceMenuProps) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<Panel>();
  // Each window loads its own data, so none exists until it is first asked for.
  const [used, setUsed] = useState<Panel[]>([]);
  const show = (next: Panel) => {
    setUsed((prev) => (prev.includes(next) ? prev : [...prev, next]));
    setPanel(next);
  };
  const close = () => setPanel(undefined);

  return (
    <>
      <Menu width={220} shadow="md" position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="gray"
            className={classes.action}
            aria-label={t("More for {{name}}", { name: space.name })}
          >
            <IconDots size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <SpaceMenuItems space={space} onNavigate={onNavigate} show={show} />
        </Menu.Dropdown>
      </Menu>

      {used.includes("import") && (
        <PageImportModal spaceId={space.id} open={panel === "import"} onClose={close} />
      )}
      {used.includes("export") && (
        <ExportModal type="space" id={space.id} open={panel === "export"} onClose={close} />
      )}
      {used.includes("settings") && (
        <SpaceSettingsModal spaceId={space.slug} opened={panel === "settings"} onClose={close} />
      )}
    </>
  );
}

// Mounted with the open menu, so closed rows ask the server for nothing.
function SpaceMenuItems({
  space,
  onNavigate,
  show,
}: SpaceMenuProps & { show: (panel: Panel) => void }) {
  const { t } = useTranslation();
  const { data: details } = useGetSpaceBySlugQuery(space.slug);
  const ability = useSpaceAbility(details?.membership?.permissions);
  const canManagePages = ability.can(SpaceCaslAction.Manage, SpaceCaslSubject.Page);
  const canManageSpace = ability.can(SpaceCaslAction.Manage, SpaceCaslSubject.Settings);
  const { exportDisabled, exportDisabledLabel } = useExportDisabled(space.slug);

  const isWatching = useSpaceWatchStatusQuery(space.id).data?.watching ?? false;
  const watch = useWatchSpaceMutation();
  const unwatch = useUnwatchSpaceMutation();

  const isFavorite = useFavoriteIds("space").has(space.id);
  const addFavorite = useAddFavoriteMutation();
  const removeFavorite = useRemoveFavoriteMutation();

  return (
    <>
      <Menu.Item
        onClick={() =>
          (isFavorite ? removeFavorite : addFavorite).mutate({ type: "space", spaceId: space.id })
        }
        leftSection={
          isFavorite ? (
            <IconStarFilled size={16} color="var(--mantine-color-yellow-filled)" />
          ) : (
            <IconStar size={16} />
          )
        }
      >
        {isFavorite ? t("Remove from favorites") : t("Add to favorites")}
      </Menu.Item>
      <Menu.Item
        onClick={() => (isWatching ? unwatch : watch).mutate(space.id)}
        leftSection={isWatching ? <IconEyeOff size={16} /> : <IconEye size={16} />}
      >
        {isWatching ? t("Stop watching space") : t("Watch space")}
      </Menu.Item>

      {canManagePages && (
        <>
          <Menu.Divider />
          <Menu.Item
            component={Link}
            to="/templates"
            onClick={onNavigate}
            leftSection={<IconTemplate size={16} />}
          >
            {t("Templates")}
          </Menu.Item>
          <Menu.Item onClick={() => show("import")} leftSection={<IconArrowDown size={16} />}>
            {t("Import pages")}
          </Menu.Item>
          <Tooltip label={exportDisabledLabel} disabled={!exportDisabled} withArrow>
            <Menu.Item
              onClick={exportDisabled ? undefined : () => show("export")}
              leftSection={<IconFileExport size={16} />}
              data-disabled={exportDisabled || undefined}
              aria-disabled={exportDisabled || undefined}
            >
              {t("Export space")}
            </Menu.Item>
          </Tooltip>
          <Menu.Item
            component={Link}
            to={`/s/${space.slug}/trash`}
            onClick={onNavigate}
            leftSection={<IconTrash size={16} />}
          >
            {t("Trash")}
          </Menu.Item>
        </>
      )}

      {details && (
        <>
          <Menu.Divider />
          <Menu.Item
            onClick={() => show("settings")}
            leftSection={canManageSpace ? <IconSettings size={16} /> : <IconUsers size={16} />}
          >
            {canManageSpace ? t("Space settings") : t("People in this space")}
          </Menu.Item>
        </>
      )}
    </>
  );
}
