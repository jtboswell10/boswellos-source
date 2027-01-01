import { Container, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { DocumentTitle } from "@/components/ui/document-title.tsx";
import FavoritesPages from "@/features/home/components/favorites-pages";
import { SpaceRows } from "@/boswell/layout/home/page-rows";
import { useFavoriteSpaces } from "@/boswell/layout/home/use-favorite-rows";

export default function FavoritesPage() {
  const { t } = useTranslation();
  const { spaces } = useFavoriteSpaces();

  return (
    <Container size={800} py="xl">
      <DocumentTitle title={t("Favorites")} />
      <Title order={1} size="h3" mb="lg">
        {t("Favorites")}
      </Title>
      <FavoritesPages />
      {spaces.length > 0 && (
        <>
          <Title order={2} size="h5" mt="xl" mb="xs">
            {t("Spaces")}
          </Title>
          <SpaceRows spaces={spaces} />
        </>
      )}
    </Container>
  );
}
