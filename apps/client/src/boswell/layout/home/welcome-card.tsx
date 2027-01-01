// BoswellOS layout (AGPL-3.0). What a new person sees first.
import { Button, Group, Paper, Text, Title } from "@mantine/core";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { buildPageUrl, getPageTitle } from "@/features/page/page.utils.ts";
import type { ISpace } from "@/features/space/types/space.types.ts";
import type { StartPage } from "@/boswell/layout/layout-api";
import { SpaceRows } from "./page-rows";

interface Props {
  name: string;
  startPage: StartPage | null;
  spaces: ISpace[];
  onDismiss: () => void;
}

export function WelcomeCard({ name, startPage, spaces, onDismiss }: Props) {
  const { t } = useTranslation();
  return (
    <Paper component="section" withBorder p="md" radius="md" aria-labelledby="home-title">
      <Title order={1} size="h2" id="home-title" mb="xs">
        {t("Welcome to {{name}}", { name })}
      </Title>
      <Text>
        {t("This is a place to keep plans, lists and notes.")}{" "}
        {spaces.length > 0 && t("Pages are kept in spaces, and yours are listed below.")}{" "}
        {spaces.some((s) => s.isPersonal) &&
          t("Only you can see your private space, unless you add someone.")}
      </Text>
      {spaces.length > 0 && (
        <nav aria-label={t("Your spaces")} style={{ marginTop: 8 }}>
          <SpaceRows spaces={spaces} />
        </nav>
      )}
      <Group mt="md" gap="sm">
        {startPage && (
          <Button
            component={Link}
            to={buildPageUrl(startPage.spaceSlug, startPage.slugId, startPage.title ?? undefined)}
            mih={44}
            maw="100%"
            leftSection={startPage.icon || undefined}
          >
            {getPageTitle(startPage.title, false, t)}
          </Button>
        )}
        <Button variant={startPage ? "default" : "filled"} mih={44} onClick={onDismiss}>
          {t("Got it")}
        </Button>
      </Group>
    </Paper>
  );
}
