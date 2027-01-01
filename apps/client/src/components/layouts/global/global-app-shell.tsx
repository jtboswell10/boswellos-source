import { AppShell, Box, rem } from "@mantine/core";
import React, { useEffect, useRef, useState } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAtom } from "jotai";
import {
  asideStateAtom,
  desktopSidebarAtom,
  mobileSidebarAtom,
  sidebarWidthAtom,
} from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { AppHeader } from "@/components/layouts/global/app-header.tsx";
import Aside from "@/components/layouts/global/aside.tsx";
import classes from "./app-shell.module.css";
import { useTrialEndAction } from "@/ee/hooks/use-trial-end-action.tsx";
import AnnouncementBanners from "@/ee/announcement/components/announcement-banners.tsx";
import { ASIDE_PANEL_ID } from "@/hooks/use-toggle-aside.tsx";
import { LicenseBar } from "@/ee/licence/components/license-bar.tsx";
import { useLicenseReminder } from "@/ee/licence/hooks/use-license-reminder.ts";
import { MAIN_CONTENT_ID, SkipToMain } from "@/components/ui/skip-to-main.tsx";
import { AiPanel } from "@/boswell/ai/ai-panel.tsx";
import { useIsPhone } from "@/boswell/layout/use-layout.ts";
import { LayoutSidebar } from "@/boswell/layout/sidebar/layout-sidebar.tsx";
import { CustomizeModal } from "@/boswell/layout/sidebar/customize-modal.tsx";
import {
  BottomBar,
  SPACES_PANEL_ID,
  SPACES_TAB_ID,
} from "@/boswell/layout/shell/bottom-bar.tsx";
import { NewPanel } from "@/boswell/layout/shell/new-panel.tsx";
import { SettingsLayout } from "@/boswell/layout/shell/settings-layout.tsx";
import { SidebarResizer } from "@/boswell/layout/shell/sidebar-resizer.tsx";

export default function GlobalAppShell({
  children,
  sessionPending = false,
}: {
  children: React.ReactNode;
  sessionPending?: boolean;
}) {
  const { t } = useTranslation();
  useTrialEndAction(!sessionPending);
  const [mobileOpened, setMobileOpened] = useAtom(mobileSidebarAtom);
  const [desktopOpened] = useAtom(desktopSidebarAtom);
  const [{ isAsideOpen, tab: asideTab }, setAsideState] =
    useAtom(asideStateAtom);
  const [sidebarWidth] = useAtom(sidebarWidthAtom);
  const [announcementsHeight, setAnnouncementsHeight] = useState(0);
  const licenseReminder = useLicenseReminder();
  const navbarRef = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();

  const location = useLocation();
  const isSettingsRoute = location.pathname.startsWith("/settings");
  const isPageRoute = location.pathname.includes("/p/");
  // On a phone the page brings its own top bar, so ours steps aside.
  const showAppHeader = !(
    isPhone && matchPath("/s/:spaceSlug/p/:pageSlug", location.pathname)
  );
  const menuOpened = isPhone ? mobileOpened : desktopOpened;
  const isAsideOverlayOpened = isPageRoute && isAsideOpen;

  const closeAside = () => setAsideState((s) => ({ ...s, isAsideOpen: false }));

  // On mobile only one panel fits; whichever opened last wins
  useEffect(() => {
    if (isAsideOpen) setMobileOpened(false);
  }, [isAsideOpen]);

  useEffect(() => {
    if (mobileOpened) setAsideState((s) => ({ ...s, isAsideOpen: false }));
  }, [mobileOpened]);

  // Going anywhere closes the phone's Spaces panel
  useEffect(() => {
    setMobileOpened(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isPhone && mobileOpened) navbarRef.current?.focus();
  }, [isPhone, mobileOpened]);

  const handleMenuKeyDown = (event: React.KeyboardEvent) => {
    // A menu inside the panel that used the key has already claimed it
    if (event.key !== "Escape" || !isPhone || event.defaultPrevented) return;
    setMobileOpened(false);
    document.getElementById(SPACES_TAB_ID)?.focus();
  };

  return (
    <>
      <SkipToMain />
      <AppShell
      // Mantine reads numeric sizes as rem; the measured banner height is in px.
      // The notch is counted here, so whatever sits below the header clears it,
      // the page's own bar on a phone included.
      header={{
        height: `calc(${showAppHeader ? rem(45) : "0px"} + ${announcementsHeight}px + env(safe-area-inset-top, 0px))`,
      }}
      navbar={{
        width: sidebarWidth,
        breakpoint: "sm",
        collapsed: {
          mobile: !mobileOpened,
          desktop: !desktopOpened,
        },
      }}
      aside={
        isPageRoute && {
          width: 350,
          breakpoint: "sm",
          collapsed: { mobile: !isAsideOpen, desktop: !isAsideOpen },
        }
      }
      padding="md"
    >
      <AppShell.Header
        className={classes.header}
        mod={{ bare: !showAppHeader }}
        withBorder={showAppHeader || announcementsHeight > 0}
      >
        {!sessionPending && (
          <>
            <AnnouncementBanners
              surface="app"
              onHeightChange={setAnnouncementsHeight}
              leading={
                licenseReminder && (
                  <LicenseBar
                    license={licenseReminder.license}
                    reminder={licenseReminder.reminder}
                    onDismiss={licenseReminder.dismiss}
                  />
                )
              }
              leadingKey={
                licenseReminder
                  ? `${licenseReminder.reminder.state}:${licenseReminder.reminder.step ?? ""}`
                  : undefined
              }
            />
            {showAppHeader && (
              <Box px={{ base: 0, sm: "md" }} h={45}>
                <AppHeader />
              </Box>
            )}
          </>
        )}
      </AppShell.Header>
      <AppShell.Navbar
        className={classes.navbar}
        withBorder={false}
        ref={navbarRef}
        id={SPACES_PANEL_ID}
        tabIndex={-1}
        aria-label={t("Main navigation")}
        // Slid off the screen, so the keyboard must not reach it either
        inert={!menuOpened}
        onKeyDown={handleMenuKeyDown}
      >
        {!sessionPending &&
          (isPhone ? (
            mobileOpened && (
              <LayoutSidebar
                variant="phone"
                onNavigate={() => setMobileOpened(false)}
              />
            )
          ) : (
            <>
              <SidebarResizer />
              <LayoutSidebar variant="desktop" />
            </>
          ))}
      </AppShell.Navbar>
      <Box
        hiddenFrom="sm"
        className={classes.mobileOverlay}
        mod={{ opened: isAsideOverlayOpened }}
        onClick={closeAside}
      />
      <AppShell.Main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className={classes.main}
      >
        {isSettingsRoute ? (
          <SettingsLayout pending={sessionPending}>{children}</SettingsLayout>
        ) : (
          children
        )}
      </AppShell.Main>

      {isPageRoute && (
        <AppShell.Aside
          id={ASIDE_PANEL_ID}
          tabIndex={-1}
          className={classes.aside}
          p="md"
          withBorder={false}
          aria-label={
            asideTab === "comments"
              ? t("Comments")
              : asideTab === "toc"
                ? t("Table of contents")
                : asideTab === "chat"
                  ? t("AI Chat")
                  : asideTab === "details"
                    ? t("Details")
                    : undefined
          }
        >
          {!sessionPending && <Aside />}
        </AppShell.Aside>
      )}
    </AppShell>
    {isPhone && <BottomBar />}
    {!sessionPending && (
      <>
        <AiPanel />
        <NewPanel />
        <CustomizeModal />
      </>
    )}
    </>
  );
}
