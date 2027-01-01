// BoswellOS layout (AGPL-3.0). Home answers "where's my stuff?"
import { Anchor, Group, Skeleton, Stack, Tabs, Text, Title } from "@mantine/core";
import { useAtom, useAtomValue } from "jotai";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import RecentChanges from "@/components/common/recent-changes";
import CreatedByMe from "@/features/home/components/created-by-me";
import HomeAiPrompt from "@/features/home/components/home-ai-prompt";
import { homeTabAtom } from "@/features/home/atoms/home-tab-atom";
import { userAtom, workspaceAtom } from "@/features/user/atoms/current-user-atom";
import { getAppName } from "@/lib/config.ts";
import { useLayoutPrefs, useMenuSpaces, useUpdateLayout } from "@/boswell/layout/use-layout";
import { HomeScreenHelp } from "./home-screen-help";
import { PageRows, RowsSkeleton, SpaceRows } from "./page-rows";
import { useFavoriteRows, useFavoriteSpaces } from "./use-favorite-rows";
import { WelcomeCard } from "./welcome-card";

const MAX_FAVORITES = 8;
const TOUCH_LINK = { display: "inline-flex", alignItems: "center", minHeight: 44 };

function Greeting() {
  const { t } = useTranslation();
  const name = useAtomValue(userAtom)?.name?.trim().split(/\s+/)[0];
  const hour = new Date().getHours();
  let text = t("Good evening");
  if (hour >= 4 && hour < 12) text = t("Good morning");
  else if (hour >= 12 && hour < 17) text = t("Good afternoon");
  return (
    <Title order={1} size="h2" id="home-title">
      {name ? `${text}, ${name}` : text}
    </Title>
  );
}

export function HomeView() {
  const { t } = useTranslation();
  const workspace = useAtomValue(workspaceAtom);
  const [tab, setTab] = useAtom(homeTabAtom);
  const prefs = useLayoutPrefs();
  const updateLayout = useUpdateLayout();
  const menu = useMenuSpaces();
  const pages = useFavoriteRows();
  const starred = useFavoriteSpaces();

  const shownPages = pages.rows.slice(0, MAX_FAVORITES);
  const shownSpaces = starred.spaces.slice(0, MAX_FAVORITES - shownPages.length);
  const favoriteCount = pages.rows.length + starred.spaces.length;
  const hasMore =
    favoriteCount > MAX_FAVORITES || pages.query.hasNextPage || starred.query.hasNextPage;

  const favoritesLoading = pages.query.isLoading || starred.query.isLoading;
  const favoritesFailed = pages.query.isError || starred.query.isError;
  // Only when we know: a failed request must not look like a first day.
  const noFavorites = !favoritesLoading && !favoritesFailed && favoriteCount === 0;
  const showWelcome = noFavorites && !!prefs.data && !prefs.data.welcomeDismissed;
  const firstLoad = favoritesLoading || prefs.isLoading;

  return (
    <Stack gap="xl">
      {firstLoad ? (
        <Skeleton height={34} width={240} aria-hidden="true" />
      ) : showWelcome ? (
        <WelcomeCard
          name={workspace?.name || getAppName()}
          startPage={prefs.data.startPage}
          spaces={menu.main}
          onDismiss={() => updateLayout.mutate({ welcomeDismissed: true })}
        />
      ) : (
        <Greeting />
      )}

      <section aria-labelledby="home-favorites">
        <Group justify="space-between" mih={44}>
          <Title order={2} size="h5" id="home-favorites">
            {t("Favorites")}
          </Title>
          {hasMore && (
            <Anchor
              component={Link}
              to="/favorites"
              size="sm"
              style={TOUCH_LINK}
              aria-label={t("Show all favorites")}
            >
              {t("Show all")}
            </Anchor>
          )}
        </Group>
        {favoritesLoading ? (
          <RowsSkeleton count={3} />
        ) : favoriteCount > 0 ? (
          <>
            {shownPages.length > 0 && <PageRows rows={shownPages} />}
            {shownSpaces.length > 0 && <SpaceRows spaces={shownSpaces} />}
          </>
        ) : (
          <Text c="dimmed" size="sm">
            {favoritesFailed
              ? t("Your favorites didn't load. Try again in a moment.")
              : t("Tap the star on any page to keep it here.")}
          </Text>
        )}
      </section>

      <HomeAiPrompt />

      <Tabs
        value={tab === "created" ? "created" : "recent"}
        onChange={(value) => value && setTab(value)}
        keepMounted={false}
      >
        <Tabs.List mb="xs" aria-label={t("Pages")}>
          <Tabs.Tab value="recent" mih={44}>
            {t("Recent")}
          </Tabs.Tab>
          <Tabs.Tab value="created" mih={44}>
            {t("Created by me")}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="recent">
          <RecentChanges />
        </Tabs.Panel>
        <Tabs.Panel value="created">
          <CreatedByMe />
        </Tabs.Panel>
      </Tabs>

      {/* The welcome lists them already. */}
      {noFavorites && !firstLoad && !showWelcome && menu.main.length > 0 && (
        <section aria-labelledby="home-spaces">
          <Title order={2} size="h5" id="home-spaces" mb="xs">
            {t("Your spaces")}
          </Title>
          <SpaceRows spaces={menu.main} />
        </section>
      )}

      <HomeScreenHelp />

      <div>
        <Anchor component={Link} to="/spaces" size="sm" style={TOUCH_LINK}>
          {t("All spaces")}
        </Anchor>
      </div>
    </Stack>
  );
}
