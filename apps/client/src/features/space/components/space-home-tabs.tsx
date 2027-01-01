import { Text, Tabs, Space } from "@mantine/core";
import { IconClockHour3, IconStar, IconUser } from "@tabler/icons-react";
import RecentChanges from "@/components/common/recent-changes";
import FavoritesPages from "@/features/home/components/favorites-pages";
import CreatedByMe from "@/features/home/components/created-by-me";
import { useParams } from "react-router-dom";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query";
import { useTranslation } from "react-i18next";
import { useAtom } from "jotai";
import { useIsPhone } from "@/boswell/layout/use-layout";
import { homeTabAtom } from "@/features/home/atoms/home-tab-atom";
import {
  prefetchCreatedBy,
  prefetchRecentChanges,
} from "@/features/page/queries/page-query";
import { prefetchFavorites } from "@/features/favorite/queries/favorite-query";

export default function SpaceHomeTabs() {
  const { t } = useTranslation();
  // With icons the third tab runs off a phone's edge.
  const isPhone = useIsPhone();
  const { spaceSlug } = useParams();
  const { data: space } = useGetSpaceBySlugQuery(spaceSlug);
  const [activeTab, setActiveTab] = useAtom(homeTabAtom);

  return (
    <Tabs
      color="dark"
      value={activeTab}
      onChange={(value) => {
        if (value) setActiveTab(value);
      }}
    >
      <Tabs.List style={{ flexWrap: "nowrap", overflowX: "auto" }}>
        <Tabs.Tab
          px={isPhone ? "xs" : undefined}
          value="recent"
          leftSection={isPhone ? undefined : <IconClockHour3 size={18} />}
          onMouseEnter={() => space?.id && prefetchRecentChanges(space.id)}
        >
          <Text size="sm" fw={500}>
            {t("Recently updated")}
          </Text>
        </Tabs.Tab>
        <Tabs.Tab
          px={isPhone ? "xs" : undefined}
          value="favorites"
          leftSection={isPhone ? undefined : <IconStar size={18} />}
          onMouseEnter={() => space?.id && prefetchFavorites("page", space.id)}
        >
          <Text size="sm" fw={500}>
            {t("Favorites")}
          </Text>
        </Tabs.Tab>
        <Tabs.Tab
          px={isPhone ? "xs" : undefined}
          value="created"
          leftSection={isPhone ? undefined : <IconUser size={18} />}
          onMouseEnter={() => space?.id && prefetchCreatedBy({ spaceId: space.id })}
        >
          <Text size="sm" fw={500}>
            {t("Created by me")}
          </Text>
        </Tabs.Tab>
      </Tabs.List>

      <Space my="md" />

      <Tabs.Panel value="recent">
        {space?.id && <RecentChanges spaceId={space.id} />}
      </Tabs.Panel>
      <Tabs.Panel value="favorites">
        {space?.id && <FavoritesPages spaceId={space.id} />}
      </Tabs.Panel>
      <Tabs.Panel value="created">
        {space?.id && <CreatedByMe spaceId={space.id} />}
      </Tabs.Panel>
    </Tabs>
  );
}
