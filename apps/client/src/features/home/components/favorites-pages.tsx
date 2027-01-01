import { IconStar } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/empty-state";
import { PageList } from "@/boswell/layout/home/page-rows";
import { useFavoriteRows } from "@/boswell/layout/home/use-favorite-rows";

interface Props {
  spaceId?: string;
}

export default function FavoritesPages({ spaceId }: Props) {
  const { t } = useTranslation();
  const { query, rows } = useFavoriteRows(spaceId);

  return (
    <PageList
      query={query}
      rows={rows}
      hideSpace={!!spaceId}
      errorText={t("Failed to fetch starred pages")}
      empty={
        <EmptyState
          icon={IconStar}
          title={t("No favorites yet")}
          description={t("Tap the star on any page to keep it here.")}
        />
      }
    />
  );
}
