// BoswellOS layout (AGPL-3.0). A few starred pages, then starred spaces.
import type { ReactNode } from "react";
import { Badge, Text } from "@mantine/core";
import { IconFileText, IconTable } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router-dom";
import { useFavoritesQuery } from "@/features/favorite/queries/favorite-query";
import { buildPageUrl, getPageTitle } from "@/features/page/page.utils";
import { SpaceAvatar } from "@/features/space/components/space-avatar";
import type { ISpace } from "@/features/space/types/space.types";
import { extractPageSlugId } from "@/lib";
import { getSpaceUrl } from "@/lib/config.ts";
import classes from "./sidebar.module.css";

const SHOWN = 5;

interface FavoritesSectionProps {
  spaces: ISpace[];
  onNavigate?: () => void;
}

export function FavoritesSection({ spaces, onNavigate }: FavoritesSectionProps) {
  const { t } = useTranslation();
  const { pageSlug } = useParams();
  const { pathname } = useLocation();
  const pageQuery = useFavoritesQuery("page");
  const spaceQuery = useFavoritesQuery("space");
  const pages = pageQuery.data?.pages.flatMap((p) => p.items).filter((f) => f.page) ?? [];
  const starredSpaces = spaceQuery.data?.pages.flatMap((p) => p.items).filter((f) => f.space) ?? [];
  const isLoading = pageQuery.isLoading || spaceQuery.isLoading;
  const isError = pageQuery.isError || spaceQuery.isError;
  const hasMore = pages.length > SHOWN || starredSpaces.length > SHOWN;
  const openPageId = extractPageSlugId(pageSlug);

  const row = (key: string, to: string, icon: ReactNode, label: string, active: boolean, archived = false) => (
    <li key={key}>
      <Link
        to={to}
        className={classes.link}
        aria-current={active ? "page" : undefined}
        data-active={active || undefined}
        onClick={onNavigate}
      >
        {icon}
        <span className={classes.label}>{label}</span>
        {archived && (
          <Badge size="xs" variant="light" color="gray" className={classes.mark}>
            {t("Archived")}
          </Badge>
        )}
      </Link>
    </li>
  );

  return (
    <section className={classes.section} aria-label={t("Favorites")}>
      <div className={classes.heading}>
        <h2 className={classes.headingText}>{t("Favorites")}</h2>
      </div>
      <ul className={classes.list}>
        {pages.slice(0, SHOWN).map(({ id, page }) =>
          row(
            id,
            buildPageUrl(spaces.find((s) => s.id === page.spaceId)?.slug, page.slugId, page.title),
            page.icon ? (
              <span className={classes.icon} aria-hidden>
                {page.icon}
              </span>
            ) : page.isBase ? (
              <IconTable className={classes.icon} aria-hidden />
            ) : (
              <IconFileText className={classes.icon} aria-hidden />
            ),
            getPageTitle(page.title, page.isBase, t),
            openPageId === page.slugId,
          ),
        )}
        {starredSpaces.slice(0, SHOWN).map(({ id, space }) =>
          row(
            id,
            getSpaceUrl(space.slug),
            <SpaceAvatar name={space.name} logo={space.logo} />,
            space.name,
            pathname === getSpaceUrl(space.slug),
            !!space.archivedAt,
          ),
        )}
      </ul>
      {!isLoading && !isError && pages.length + starredSpaces.length === 0 && (
        <Text className={classes.note}>{t("Star a page to keep it here")}</Text>
      )}
      {isError && <Text className={classes.note}>{t("Favorites can't be shown right now.")}</Text>}
      {hasMore && (
        <Link to="/favorites" className={classes.quietLink} onClick={onNavigate}>
          {t("Show all")}
        </Link>
      )}
    </section>
  );
}
