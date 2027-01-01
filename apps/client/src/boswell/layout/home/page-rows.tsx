// BoswellOS layout (AGPL-3.0). Page and space lists that fit any screen width.
import { ReactNode } from "react";
import { Badge, Button, Skeleton, Text } from "@mantine/core";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageListIcon } from "@/components/common/page-list-icon";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import { AvatarIconType } from "@/features/attachments/types/attachment.types.ts";
import { buildPageUrl, getPageTitle } from "@/features/page/page.utils.ts";
import { usePagePrefetch } from "@/features/page/hooks/use-page-prefetch";
import { getSpaceUrl } from "@/lib/config.ts";
import classes from "./page-rows.module.css";

export interface PageRow {
  key: string;
  pageId: string;
  slugId: string;
  title: string | null;
  icon?: string | null;
  isBase?: boolean;
  space?: { slug?: string; name?: string; archivedAt?: Date | string | null };
  editor?: { name: string; avatarUrl?: string; isMe: boolean } | null;
  time?: string;
}

export function PageRows({
  rows,
  hideSpace,
}: {
  rows: PageRow[];
  hideSpace?: boolean;
}) {
  const { t } = useTranslation();
  const { prefetch, cancel } = usePagePrefetch();

  return (
    <ul className={classes.list}>
      {rows.map((row) => {
        const spaceName = hideSpace ? undefined : row.space?.name;
        return (
          <li key={row.key}>
            <Link
              className={classes.row}
              to={buildPageUrl(row.space?.slug, row.slugId, row.title ?? undefined)}
              onMouseEnter={() => prefetch(row.pageId)}
              onMouseLeave={cancel}
            >
              <span className={classes.icon} aria-hidden="true">
                <PageListIcon icon={row.icon} isBase={row.isBase} />
              </span>
              <div className={classes.text}>
                <div className={classes.title}>
                  {getPageTitle(row.title, row.isBase, t)}
                </div>
                {(spaceName || row.editor || row.time) && (
                  <div className={classes.meta}>
                    {spaceName && <span className={classes.space}>{spaceName}</span>}
                    {row.editor && (
                      <span className={classes.editor}>
                        <span className={classes.avatar} aria-hidden="true">
                          <CustomAvatar
                            name={row.editor.name}
                            avatarUrl={row.editor.avatarUrl}
                            size={20}
                            radius="xl"
                          />
                        </span>
                        <span>{row.editor.isMe ? t("You") : row.editor.name}</span>
                      </span>
                    )}
                    {row.time && <span className={classes.fixed}>{row.time}</span>}
                  </div>
                )}
              </div>
              {!hideSpace && row.space?.archivedAt && (
                <Badge size="xs" variant="light" color="gray" flex="none">
                  {t("Archived")}
                </Badge>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export interface SpaceRow {
  id: string;
  name: string;
  slug: string;
  logo?: string | null;
}

export function SpaceRows({ spaces }: { spaces: SpaceRow[] }) {
  return (
    <ul className={classes.list}>
      {spaces.map((space) => (
        <li key={space.id}>
          <Link className={classes.row} to={getSpaceUrl(space.slug)}>
            <span className={classes.icon} aria-hidden="true">
              <CustomAvatar
                name={space.name}
                avatarUrl={space.logo ?? undefined}
                type={AvatarIconType.SPACE_ICON}
                color="initials"
                variant="filled"
                size={24}
              />
            </span>
            <div className={classes.text}>
              <div className={classes.title}>{space.name}</div>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function RowsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} height={40} my="sm" radius="sm" />
      ))}
    </div>
  );
}

interface PageListProps {
  query: {
    isLoading: boolean;
    isError: boolean;
    hasNextPage?: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
  };
  rows: PageRow[];
  hideSpace?: boolean;
  errorText: string;
  empty: ReactNode;
}

/** A paged list with its loading, failed and empty states. */
export function PageList({ query, rows, hideSpace, errorText, empty }: PageListProps) {
  const { t } = useTranslation();
  if (query.isLoading) return <RowsSkeleton count={6} />;
  // A failed refresh shouldn't take away a list that is already there.
  if (query.isError && rows.length === 0) return <Text>{errorText}</Text>;
  if (rows.length === 0 && !query.hasNextPage) return <>{empty}</>;

  return (
    <>
      <PageRows rows={rows} hideSpace={hideSpace} />
      {query.hasNextPage && (
        <Button
          variant="subtle"
          fullWidth
          mih={44}
          mt="sm"
          mb="xl"
          onClick={() => query.fetchNextPage()}
          loading={query.isFetchingNextPage}
        >
          {t("Load more")}
        </Button>
      )}
    </>
  );
}
