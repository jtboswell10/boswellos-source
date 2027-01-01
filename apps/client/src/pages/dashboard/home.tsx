import { Container } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { DocumentTitle } from "@/components/ui/document-title.tsx";
import { HomeView } from "@/boswell/layout/home/home-view";

export default function Home() {
  const { t } = useTranslation();

  return (
    <>
      <DocumentTitle title={t("Home")} />
      <Container size={800} py="xl">
        <HomeView />
      </Container>
    </>
  );
}
