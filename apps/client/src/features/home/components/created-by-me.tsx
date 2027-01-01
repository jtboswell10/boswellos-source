import { IconFiles } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/empty-state";
import { formattedDate } from "@/lib/time";
import { useCreatedByQuery } from "@/features/page/queries/page-query";
import { PageList } from "@/boswell/layout/home/page-rows";

type Props = {
  spaceId?: string;
};

export default function CreatedByMe({ spaceId }: Props) {
  const { t } = useTranslation();
  const query = useCreatedByQuery({ spaceId });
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
        time: formattedDate(page.createdAt),
      }))}
      hideSpace={!!spaceId}
      errorText={t("Failed to fetch pages")}
      empty={
        <EmptyState
          icon={IconFiles}
          title={t("No pages yet")}
          description={t("Pages you create will show up here.")}
        />
      }
    />
  );
}
