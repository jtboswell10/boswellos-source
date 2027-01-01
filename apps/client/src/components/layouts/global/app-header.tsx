import {
  Badge,
  Group,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import classes from "./app-header.module.css";
import React from "react";
import TopMenu from "@/components/layouts/global/top-menu.tsx";
import { Link, useLocation } from "react-router-dom";
import useToggleAside from "@/hooks/use-toggle-aside.tsx";
import APP_ROUTE from "@/lib/app-route.ts";
import { useAtom } from "jotai";
import { desktopSidebarAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { useToggleSidebar } from "@/components/layouts/global/hooks/hooks/use-toggle-sidebar.ts";
import SidebarToggle from "@/components/ui/sidebar-toggle-button.tsx";
import { useTranslation } from "react-i18next";
import useTrial from "@/ee/hooks/use-trial.tsx";
import { isCloud } from "@/lib/config.ts";
import { SearchControl } from "@/features/search/components/search-control.tsx";
import { searchSpotlight } from "@/features/search/constants.ts";
import { NotificationPopover } from "@/features/notification/components/notification-popover.tsx";
import { workspaceAtom } from "@/features/user/atoms/current-user-atom.ts";
import { AiHeaderButton } from "@/boswell/ai/ai-header-button.tsx";
import { useIsPhone } from "@/boswell/layout/use-layout.ts";

const links = [
  { link: APP_ROUTE.HOME, label: "Home" },
];

export function AppHeader() {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const [desktopOpened] = useAtom(desktopSidebarAtom);
  const toggleDesktop = useToggleSidebar(desktopSidebarAtom);
  const { isTrial, trialDaysLeft } = useTrial();
  const location = useLocation();
  const toggleAside = useToggleAside();
  const [workspace] = useAtom(workspaceAtom);
  const aiChatEnabled = workspace?.settings?.ai?.chat === true;

  const isPageRoute = location.pathname.includes("/p/");

  const items = links.map((link) => (
    <Link key={link.label} to={link.link} className={classes.link}>
      {t(link.label)}
    </Link>
  ));

  // The bottom bar has Home, Search, New and Spaces, so little is left for the top.
  if (isPhone) {
    return (
      <Group h="100%" pl="md" pr="xs" justify="space-between" wrap="nowrap">
        <Link to="/home" className={classes.brand}>
          <img
            src="/icons/favicon-32x32.png"
            alt=""
            width={22}
            height={22}
          />
          <Text fw={600}>BoswellOS</Text>
        </Link>
        <Group gap={0} wrap="nowrap" className={classes.phoneActions}>
          <NotificationPopover />
          <TopMenu />
        </Group>
      </Group>
    );
  }

  return (
    <>
      <Group h="100%" px="md" justify="space-between" wrap={"nowrap"}>
        <Group wrap="nowrap">
          <Tooltip label={t("Sidebar toggle")}>
            <SidebarToggle
              aria-label={t("Sidebar toggle")}
              opened={desktopOpened}
              onClick={toggleDesktop}
              size="sm"
            />
          </Tooltip>

          <Link to="/home" className={classes.brand} aria-label="BoswellOS">
            <Text
              size="lg"
              fw={600}
              style={{ userSelect: "none" }}
            >
              BoswellOS
            </Text>
          </Link>

          <Group ml={50} gap={5}>
            {items}
          </Group>
        </Group>

        <SearchControl onClick={searchSpotlight.open} />

        <Group px={"xl"} wrap="nowrap">
          <AiHeaderButton />
          {aiChatEnabled && (
            <UnstyledButton
              component={Link}
              to="/ai"
              className={classes.link}
              onClick={(e: React.MouseEvent) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
                  return;
                }
                if (isPageRoute) {
                  e.preventDefault();
                  toggleAside("chat");
                }
              }}
            >
              {t("AI Chat")}
            </UnstyledButton>
          )}
          <NotificationPopover />
          {isCloud() && isTrial && trialDaysLeft !== 0 && (
            <Badge
              variant="light"
              style={{ cursor: "pointer" }}
              component={Link}
              to={APP_ROUTE.SETTINGS.WORKSPACE.BILLING}
              visibleFrom="xs"
            >
              {trialDaysLeft === 1
                ? "1 day left"
                : `${trialDaysLeft} days left`}
            </Badge>
          )}
          <TopMenu />
        </Group>
      </Group>
    </>
  );
}
