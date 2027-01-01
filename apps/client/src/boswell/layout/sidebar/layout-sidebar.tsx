// BoswellOS layout (AGPL-3.0). The one menu, on every screen.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Skeleton, Text, UnstyledButton } from "@mantine/core";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import {
  IconAdjustmentsHorizontal,
  IconChevronDown,
  IconChevronRight,
  IconHome,
  IconLayoutGrid,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTemplate,
  IconUserPlus,
} from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAtom, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router-dom";
import { InvitePeopleModal } from "@/boswell/layout/invite/invite-people-modal";
import { customizeOpenAtom, newPanelAtom } from "@/boswell/layout/layout-atoms";
import { useMenuSpaces } from "@/boswell/layout/use-layout";
import { searchSpotlight } from "@/features/search/constants";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import type { ISpace } from "@/features/space/types/space.types";
import useUserRole from "@/hooks/use-user-role.tsx";
import { extractPageSlugId } from "@/lib";
import { getSpaceUrl } from "@/lib/config.ts";
import { FavoritesSection } from "./favorites-section";
import { moreOpenAtom, openSpacesAtom, withSpaceOpen } from "./sidebar-state";
import { SpaceRow } from "./space-row";
import classes from "./sidebar.module.css";

export interface LayoutSidebarProps {
  /** "phone" is the full-width Spaces panel: no Home, Search or New rows. */
  variant?: "desktop" | "phone";
  /** Called after any choice that changes the screen. */
  onNavigate?: () => void;
}

export function LayoutSidebar({ variant = "desktop", onNavigate }: LayoutSidebarProps) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { spaceSlug, pageSlug } = useParams();
  const { isAdmin } = useUserRole();
  const queryClient = useQueryClient();
  const isPhone = variant === "phone";

  const { main, more, all, isLoading, isError } = useMenuSpaces();
  const [storedOpen, setStoredOpen] = useAtom(openSpacesAtom);
  const [moreStored, setMoreStored] = useAtom(moreOpenAtom);
  const setNewPanel = useSetAtom(newPanelAtom);
  const setCustomizeOpen = useSetAtom(customizeOpenAtom);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  const routeSlug = spaceSlug?.toLowerCase();
  const listed = all.find((s) => s.slug.toLowerCase() === routeSlug);
  // An archived space, or one past the first hundred, isn't in the list.
  const { data: unlisted } = useGetSpaceBySlugQuery(
    routeSlug && !isLoading && !listed ? spaceSlug : undefined,
  );
  const current: ISpace | undefined = routeSlug ? (listed ?? unlisted) : undefined;
  const currentId = current?.id;
  const pageId = extractPageSlugId(pageSlug);
  const inMore = !!currentId && more.some((s) => s.id === currentId);
  const extra = current && !inMore && !main.some((s) => s.id === currentId) ? current : undefined;

  // The current page's space opens by itself, without being remembered as the
  // person's choice; closing it sticks until they go to another page.
  const [autoOpen, setAutoOpen] = useState<string>();
  const [autoMore, setAutoMore] = useState(false);
  useEffect(() => {
    if (!currentId) return;
    setAutoOpen(currentId);
    setAutoMore(inMore);
  }, [currentId, pageId, inMore]);

  const changeOpen = useCallback(
    (id: string, open: boolean) => {
      setStoredOpen(withSpaceOpen(storedOpen, id, open));
      if (!open) setAutoOpen((prev) => (prev === id ? undefined : prev));
    },
    [storedOpen, setStoredOpen],
  );
  const moreOpened = moreStored || autoMore;
  const toggleMore = () => {
    setMoreStored(!moreOpened);
    setAutoMore(false);
  };

  // Registered once here because every open tree shares this scroller.
  useEffect(() => {
    if (!scroller) return;
    return autoScrollForElements({
      element: scroller,
      canScroll: ({ source }) => source.data.uniqueContextId !== undefined,
    });
  }, [scroller]);

  const spaceRow = (space: ISpace) => (
    <SpaceRow
      key={space.id}
      space={space}
      opened={storedOpen.includes(space.id) || autoOpen === space.id}
      active={pathname.toLowerCase() === getSpaceUrl(space.slug).toLowerCase()}
      onOpenChange={changeOpen}
      onNavigate={onNavigate}
      scrollElement={scroller}
    />
  );

  const navLink = (to: string, label: string, icon: ReactNode, active = pathname === to) => (
    <Link
      to={to}
      className={classes.link}
      aria-current={active ? "page" : undefined}
      data-active={active || undefined}
      onClick={onNavigate}
    >
      {icon}
      <span className={classes.label}>{label}</span>
    </Link>
  );

  const spacesSection = (
    <section className={classes.section} aria-label={t("Spaces")}>
      <div className={classes.heading}>
        <h2 className={classes.headingText}>{t("Spaces")}</h2>
        <UnstyledButton
          className={classes.customize}
          aria-label={t("Customize your spaces")}
          onClick={() => setCustomizeOpen(true)}
        >
          <IconAdjustmentsHorizontal size={14} aria-hidden />
          {t("Customize")}
        </UnstyledButton>
      </div>
      {isLoading && (
        <div aria-hidden>
          {[0, 1, 2].map((n) => (
            <Skeleton key={n} height={20} my={10} mx={8} width="70%" />
          ))}
        </div>
      )}
      {isError && all.length === 0 && (
        <div className={classes.note} role="alert">
          <Text size="sm">{t("Your spaces can't be shown right now.")}</Text>
          <Button
            size="xs"
            variant="default"
            mt="xs"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["spaces"] })}
          >
            {t("Try again")}
          </Button>
        </div>
      )}
      {!isLoading && !isError && main.length === 0 && !extra && (
        <Text className={classes.note}>{t("No spaces in your menu yet")}</Text>
      )}
      {!isLoading && (
        <ul className={classes.list}>
          {main.map(spaceRow)}
          {extra && spaceRow(extra)}
        </ul>
      )}
      {!isLoading && more.length > 0 && (
        <>
          <UnstyledButton
            className={classes.link}
            aria-expanded={moreOpened}
            onClick={toggleMore}
          >
            {moreOpened ? (
              <IconChevronDown className={classes.icon} aria-hidden />
            ) : (
              <IconChevronRight className={classes.icon} aria-hidden />
            )}
            <span className={classes.label}>
              {t("More spaces ({{number}})", { number: more.length })}
            </span>
          </UnstyledButton>
          {moreOpened && <ul className={classes.list}>{more.map(spaceRow)}</ul>}
        </>
      )}
    </section>
  );

  const favorites = <FavoritesSection spaces={all} onNavigate={onNavigate} />;

  const rest = (
    <div className={classes.rest}>
      {navLink("/spaces", t("All spaces"), <IconLayoutGrid className={classes.icon} aria-hidden />)}
      {navLink("/templates", t("Templates"), <IconTemplate className={classes.icon} aria-hidden />)}
      {isAdmin && (
        <UnstyledButton className={classes.link} onClick={() => setInviteOpen(true)}>
          <IconUserPlus className={classes.icon} aria-hidden />
          <span className={classes.label}>{t("Invite people")}</span>
        </UnstyledButton>
      )}
      {navLink(
        "/settings/account/profile",
        t("Settings"),
        <IconSettings className={classes.icon} aria-hidden />,
        pathname.startsWith("/settings"),
      )}
    </div>
  );

  return (
    <nav className={classes.menu} data-variant={variant} aria-label={t("Menu")}>
      {!isPhone && (
        <div className={classes.top}>
          <UnstyledButton className={classes.link} onClick={() => searchSpotlight.open()}>
            <IconSearch className={classes.icon} aria-hidden />
            <span className={classes.label}>{t("Search")}</span>
          </UnstyledButton>
          {navLink("/home", t("Home"), <IconHome className={classes.icon} aria-hidden />)}
          <Button
            fullWidth
            variant="default"
            className={classes.new}
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() => setNewPanel({ opened: true, spaceId: currentId })}
          >
            {t("New")}
          </Button>
        </div>
      )}
      <div ref={setScroller} className={classes.scroller}>
        <div>
          {isPhone ? (
            <>
              {spacesSection}
              {favorites}
              {rest}
            </>
          ) : (
            <>
              {favorites}
              {spacesSection}
            </>
          )}
        </div>
      </div>
      {!isPhone && rest}
      {isAdmin && (
        <InvitePeopleModal
          opened={inviteOpen}
          onClose={() => setInviteOpen(false)}
          spaceId={currentId}
        />
      )}
    </nav>
  );
}
