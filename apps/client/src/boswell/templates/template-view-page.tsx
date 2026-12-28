// BoswellOS page templates (AGPL-3.0).
// /templates/:templateId: the read-only preview, with a way to use it in a space.
import { useState } from "react";
import { Anchor, Button, Container, Group, Stack, Text, Title } from "@mantine/core";
import { IconArrowLeft } from "@tabler/icons-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DocumentTitle } from "@/components/ui/document-title";
import { SpaceSelect } from "@/features/space/components/sidebar/space-select";
import type { ISpace } from "@/features/space/types/space.types";
import { useTreeMutation } from "@/features/page/tree/hooks/use-tree-mutation";
import { TemplatePreview } from "./template-preview";
import { TemplateManageMenu } from "./template-manage";
import { useTemplate } from "./templates-queries";
import classes from "./templates.module.css";

export default function TemplateViewPage() {
  const { t } = useTranslation();
  const { templateId } = useParams();
  const navigate = useNavigate();
  const { data } = useTemplate(templateId);
  const [space, setSpace] = useState<ISpace | null>(null);
  const [busy, setBusy] = useState(false);
  const { handleCreate } = useTreeMutation(space?.id ?? "");

  const use = async () => {
    if (!space || !templateId || busy) return;
    setBusy(true);
    try {
      await handleCreate(null, { templateId, spaceSlug: space.slug });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Container size={800} py="xl">
      <DocumentTitle title={data?.title || t("Templates")} />
      <Anchor component={Link} to="/templates" size="sm" mb="md" display="inline-flex">
        <IconArrowLeft size={16} aria-hidden="true" />
        <span style={{ marginLeft: 4 }}>{t("All templates")}</span>
      </Anchor>

      <div className={classes.pageHead}>
        <Title order={1} size="h3">
          {data?.title || t("Template")}
        </Title>
        {data && (
          <TemplateManageMenu template={data} onDeleted={() => navigate("/templates")} />
        )}
      </div>
      {data?.description && (
        <Text size="sm" c="dimmed" mb="md">
          {data.description}
        </Text>
      )}

      <Stack gap="md">
        <Group align="flex-end" gap="sm">
          <div style={{ flex: "1 1 220px", maxWidth: 360 }}>
            <SpaceSelect
              label={t("Make a page in")}
              onChange={setSpace}
              withinPortal
            />
          </div>
          <Button onClick={use} disabled={!space || !templateId} loading={busy}>
            {space ? t("Use template in {{name}}", { name: space.name }) : t("Use template")}
          </Button>
        </Group>
        {templateId && <TemplatePreview templateId={templateId} />}
      </Stack>
    </Container>
  );
}
