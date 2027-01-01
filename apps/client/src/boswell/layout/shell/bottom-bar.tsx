// BoswellOS layout (AGPL-3.0). The phone's bottom bar: Home, Search, New, Spaces.
import { useLayoutEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAtom, useSetAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { IconHome, IconLayoutGrid, IconPlus, IconSearch } from "@tabler/icons-react";
import {
  asideStateAtom,
  mobileSidebarAtom,
} from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { searchSpotlight } from "@/features/search/constants.ts";
import { newPanelAtom } from "../layout-atoms";
import { useKeyboardOpen } from "./use-keyboard-open";
import classes from "./bottom-bar.module.css";

export const SPACES_TAB_ID = "bottom-bar-spaces";
export const SPACES_PANEL_ID = "main-menu";

/** Rendered on phones only. */
export function BottomBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [spacesOpen, setSpacesOpen] = useAtom(mobileSidebarAtom);
  const setAside = useSetAtom(asideStateAtom);
  const setNewPanel = useSetAtom(newPanelAtom);
  const keyboardOpen = useKeyboardOpen();

  // Everything that must stay clear of the bar (content, panels, toasts) reads this from the root.
  useLayoutEffect(() => {
    if (keyboardOpen) return;
    const root = document.documentElement;
    root.setAttribute("data-bottom-bar", "");
    return () => root.removeAttribute("data-bottom-bar");
  }, [keyboardOpen]);

  if (keyboardOpen) return null;

  const closePanels = () => {
    setSpacesOpen(false);
    setAside((s) => ({ ...s, isAsideOpen: false }));
  };

  const onHome = !spacesOpen && pathname === "/home";
  const inSpaces = spacesOpen || pathname === "/spaces" || pathname.startsWith("/s/");

  return (
    <nav className={classes.bar} aria-label={t("Quick menu")}>
      <Link
        to="/home"
        className={classes.tab}
        data-active={onHome || undefined}
        aria-current={pathname === "/home" ? "page" : undefined}
        onClick={closePanels}
      >
        <IconHome size={22} aria-hidden />
        {t("Home")}
      </Link>
      <button
        type="button"
        className={classes.tab}
        aria-haspopup="dialog"
        onClick={() => {
          closePanels();
          searchSpotlight.open();
        }}
      >
        <IconSearch size={22} aria-hidden />
        {t("Search")}
      </button>
      <button
        type="button"
        className={classes.tab}
        aria-haspopup="dialog"
        onClick={() => {
          closePanels();
          setNewPanel({ opened: true });
        }}
      >
        <IconPlus size={22} aria-hidden />
        {t("New")}
      </button>
      <button
        type="button"
        id={SPACES_TAB_ID}
        className={classes.tab}
        data-active={inSpaces || undefined}
        aria-expanded={spacesOpen}
        aria-controls={SPACES_PANEL_ID}
        onClick={() => setSpacesOpen(!spacesOpen)}
      >
        <IconLayoutGrid size={22} aria-hidden />
        {t("Spaces")}
      </button>
    </nav>
  );
}
