import {
  ActionIcon,
  Anchor,
  Breadcrumbs,
  Button,
  Popover,
  Text,
  Tooltip,
} from "@mantine/core";
import { IconDots } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { type PathPage, usePagePath } from "@/boswell/layout/page/use-page-path";
import { buildPageUrl, getPageTitle } from "@/features/page/page.utils.ts";
import { usePageQuery } from "@/features/page/queries/page-query.ts";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import { extractPageSlugId } from "@/lib";
import { getSpaceUrl } from "@/lib/config.ts";
import classes from "./breadcrumb.module.css";

function getTitle(node: PathPage, t: TFunction) {
  const name = getPageTitle(node.name, node.isBase, t);
  return node.icon ? `${node.icon} ${name}` : name;
}

/** The space, then the pages above this one, then this page. */
export default function Breadcrumb() {
  const { t } = useTranslation();
  const { pageSlug, spaceSlug: routeSlug } = useParams();
  const { data: page } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const spaceSlug = page?.space?.slug ?? routeSlug;
  const { data: space } = useGetSpaceBySlugQuery(spaceSlug);
  const spaceName = page?.space?.name ?? space?.name;
  const path = usePagePath();

  const renderLink = (key: string, to: string, label: string, isCurrent = false) => (
    <Tooltip label={label} key={key}>
      <Anchor
        component={Link}
        to={to}
        underline="never"
        fz="sm"
        className={classes.truncatedText}
        aria-current={isCurrent ? "page" : undefined}
      >
        {label}
      </Anchor>
    </Tooltip>
  );

  const renderPage = (node: PathPage) =>
    renderLink(
      node.id,
      buildPageUrl(spaceSlug, node.slugId, node.name),
      getTitle(node, t),
      node === path[path.length - 1],
    );

  const items =
    path.length > 3
      ? [
          renderPage(path[0]),
          <Popover
            width={250}
            position="bottom"
            withArrow
            shadow="xl"
            key="hidden-nodes"
          >
            <Popover.Target>
              <ActionIcon
                color="gray"
                variant="transparent"
                aria-label={t("Show hidden breadcrumbs")}
              >
                <IconDots size={20} stroke={2} />
              </ActionIcon>
            </Popover.Target>
            <Popover.Dropdown>
              {path.slice(1, -1).map((node) => (
                <Button
                  key={node.id}
                  fullWidth
                  justify="start"
                  component={Link}
                  to={buildPageUrl(spaceSlug, node.slugId, node.name)}
                  variant="default"
                  style={{ border: "none" }}
                >
                  <Text fz="sm" className={classes.truncatedText}>
                    {getTitle(node, t)}
                  </Text>
                </Button>
              ))}
            </Popover.Dropdown>
          </Popover>,
          renderPage(path[path.length - 1]),
        ]
      : path.map(renderPage);

  if (spaceSlug && spaceName) {
    items.unshift(renderLink("space", getSpaceUrl(spaceSlug), spaceName));
  }

  return (
    <nav aria-label={t("Breadcrumb")} className={classes.breadcrumbDiv}>
      {items.length > 0 && (
        <Breadcrumbs className={classes.breadcrumbs}>{items}</Breadcrumbs>
      )}
    </nav>
  );
}
