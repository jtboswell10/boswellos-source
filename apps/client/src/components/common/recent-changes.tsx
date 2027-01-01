import { useAtomValue } from "jotai";
import { IconFiles } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { formattedDate } from "@/lib/time.ts";
import { useRecentChangesQuery } from "@/features/page/queries/page-query.ts";
import { userAtom } from "@/features/user/atoms/current-user-atom";
import { PageList } from "@/boswell/layout/home/page-rows";

interface Props {
  spaceId?: string;
}

export default function RecentChanges({ spaceId }: Props) {
  const { t } = useTranslation();
  const currentUser = useAtomValue(userAtom);
  const query = useRecentChangesQuery(spaceId);
  const pages = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <PageList
      query={query}
      rows={pages.map((page) => ({
        key: page.id,
        pageId: page.id,
        slugId: page.slugId,
        title: page.title,
        icon: page.icon,
        isBase: page.isBase,
        space: page.space,
        editor: page.lastUpdatedBy && {
          name: page.lastUpdatedBy.name,
          avatarUrl: page.lastUpdatedBy.avatarUrl,
          isMe: page.lastUpdatedBy.id === currentUser?.id,
        },
        time: formattedDate(page.updatedAt),
      }))}
      hideSpace={!!spaceId}
      errorText={t("Failed to fetch recent pages")}
      empty={
        <EmptyState
          icon={IconFiles}
          title={t("No pages yet")}
          description={t("New and changed pages will show up here.")}
        />
      }
    />
  );
}
