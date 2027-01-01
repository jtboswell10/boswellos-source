// BoswellOS layout (AGPL-3.0). Page buttons that don't fit the phone's top bar.
import { Menu } from "@mantine/core";
import { IconEye, IconList, IconMessage, IconPencil } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { usePageEditMode } from "@/ee/page-verification/hooks/use-page-edit-mode";
import { PageEditMode } from "@/features/user/types/user.types.ts";
import useToggleAside from "@/hooks/use-toggle-aside.tsx";

function EditModeItem({ pageId }: { pageId?: string }) {
  const { t } = useTranslation();
  const { editMode, changeEditMode } = usePageEditMode(pageId);
  const reading = editMode === PageEditMode.Read;
  return (
    <Menu.Item
      leftSection={reading ? <IconPencil size={16} /> : <IconEye size={16} />}
      onClick={() =>
        changeEditMode(reading ? PageEditMode.Edit : PageEditMode.Read)
      }
    >
      {reading ? t("Edit this page") : t("Just read this page")}
    </Menu.Item>
  );
}

export function PhoneMenuItems({
  pageId,
  isBase,
  readOnly,
}: {
  pageId?: string;
  isBase?: boolean;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const toggleAside = useToggleAside();
  return (
    <>
      {!readOnly && !isBase && <EditModeItem pageId={pageId} />}
      <Menu.Item
        leftSection={<IconMessage size={16} />}
        onClick={() => toggleAside("comments")}
      >
        {t("Comments")}
      </Menu.Item>
      {!isBase && (
        <Menu.Item
          leftSection={<IconList size={16} />}
          onClick={() => toggleAside("toc")}
        >
          {t("Table of contents")}
        </Menu.Item>
      )}
      <Menu.Divider />
    </>
  );
}
