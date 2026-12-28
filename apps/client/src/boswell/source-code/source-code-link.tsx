// BoswellOS (AGPL-3.0). Offers our modified source to people using the site.
// Shows nothing until SOURCE_CODE_URL is set on the server.
import { Anchor, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { getSourceCodeUrl } from "@/lib/config.ts";

export function SourceCodeLink() {
  const { t } = useTranslation();
  const url = getSourceCodeUrl();
  if (!url) return null;
  return (
    <Text size="xs" ta="center" py="md">
      <Anchor href={url} target="_blank" rel="noreferrer" c="dimmed" size="xs">
        {t("Source code")}
      </Anchor>
    </Text>
  );
}
