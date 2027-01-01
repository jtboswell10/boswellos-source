// BoswellOS layout (AGPL-3.0). An admin picks the page newcomers see first.
import { Menu } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFlag, IconFlagOff } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useLayoutPrefs, useSetStartPage } from "@/boswell/layout/use-layout";
import { useUserRole } from "@/hooks/use-user-role.tsx";

export function StartPageMenuItem({ pageId }: { pageId?: string }) {
  const { t } = useTranslation();
  const { isAdmin } = useUserRole();
  const { data: prefs } = useLayoutPrefs(isAdmin);
  const setStartPage = useSetStartPage();

  // Without the current choice the label could say the opposite of the truth.
  if (!isAdmin || !pageId || !prefs) return null;
  const isStart = prefs.startPage?.id === pageId;

  const toggle = () =>
    setStartPage.mutate(isStart ? null : pageId, {
      onSuccess: () =>
        notifications.show({
          message: isStart
            ? t("This is no longer the Start here page.")
            : t("New people will see this page first."),
        }),
      onError: () =>
        notifications.show({
          message: t("That didn't save. Please try again."),
          color: "red",
        }),
    });

  return (
    <Menu.Item
      leftSection={isStart ? <IconFlagOff size={16} /> : <IconFlag size={16} />}
      onClick={toggle}
      disabled={setStartPage.isPending}
    >
      {isStart
        ? t("Stop using as Start here page")
        : t("Use as the Start here page")}
    </Menu.Item>
  );
}
