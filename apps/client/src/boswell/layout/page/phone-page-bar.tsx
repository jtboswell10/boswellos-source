// BoswellOS layout (AGPL-3.0). The one bar at the top of a page on a phone.
import type { ReactNode } from "react";
import { ActionIcon } from "@mantine/core";
import { IconChevronLeft } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useIsPhone } from "@/boswell/layout/use-layout";
import { buildPageUrl } from "@/features/page/page.utils.ts";
import { usePageQuery } from "@/features/page/queries/page-query.ts";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import { extractPageSlugId } from "@/lib";
import { getSpaceUrl } from "@/lib/config.ts";
import { usePagePath } from "./use-page-path";
import classes from "./phone-page-bar.module.css";

/** The router numbers its own history entries; 0 is the screen people came in on. */
function cameFromInsideTheApp() {
  return (window.history.state?.idx ?? 0) > 0;
}

function BackButton({ spaceSlug }: { spaceSlug?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const path = usePagePath();

  const goBack = () => {
    if (cameFromInsideTheApp()) {
      navigate(-1);
      return;
    }
    const parent = path[path.length - 2];
    const up = parent
      ? buildPageUrl(spaceSlug, parent.slugId, parent.name)
      : spaceSlug
        ? getSpaceUrl(spaceSlug)
        : "/home";
    // Replace, or Back on the next screen would return here and loop.
    navigate(up, { replace: true });
  };

  return (
    <ActionIcon
      variant="subtle"
      color="dark"
      size={44}
      aria-label={t("Back")}
      onClick={goBack}
    >
      <IconChevronLeft size={26} stroke={2} className={classes.backIcon} />
    </ActionIcon>
  );
}

/** Back, the space's name, then whatever buttons the page has. */
export function PhonePageBar({ children }: { children?: ReactNode }) {
  const { spaceSlug: routeSlug, pageSlug } = useParams();
  const { data: page } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const spaceSlug = page?.space?.slug ?? routeSlug;
  const { data: space } = useGetSpaceBySlugQuery(spaceSlug);
  const spaceName = page?.space?.name ?? space?.name;

  return (
    <div className={classes.bar} data-page-header="true">
      <BackButton spaceSlug={spaceSlug} />
      {spaceSlug && spaceName ? (
        <Link to={getSpaceUrl(spaceSlug)} className={classes.space} dir="auto">
          {spaceName}
        </Link>
      ) : (
        <span className={classes.space} />
      )}
      {children}
    </div>
  );
}

/**
 * Back for a page that is still loading or didn't open. The app header is
 * hidden on these routes, so without it there would be no way out.
 */
export function PhonePageBarWhileWaiting() {
  const isPhone = useIsPhone();
  const { spaceSlug } = useParams();
  return isPhone && spaceSlug ? <PhonePageBar /> : null;
}
