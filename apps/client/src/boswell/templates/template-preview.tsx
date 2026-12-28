// BoswellOS page templates (AGPL-3.0).
// A template shown read-only, with the same editor extensions as a normal page.
import { Alert, Button, Loader, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import ReadonlyPageEditor from "@/features/editor/readonly-page-editor";
import { useTemplate } from "./templates-queries";
import classes from "./templates.module.css";

export function TemplatePreview({ templateId }: { templateId: string }) {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch, isFetching } = useTemplate(templateId);

  if (isLoading) {
    return (
      <div className={classes.center} role="status" aria-live="polite">
        <Loader size="sm" aria-hidden="true" />
        <Text size="sm" c="dimmed">
          {t("Loading the template")}
        </Text>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className={classes.center}>
        <Alert color="red" role="alert" title={t("Could not open this template")}>
          {t("It may have been deleted, or the connection dropped.")}
        </Alert>
        <Button variant="default" size="xs" loading={isFetching} onClick={() => refetch()}>
          {t("Try again")}
        </Button>
      </div>
    );
  }

  return (
    <div aria-label={t("Preview of {{name}}", { name: data.title })} role="region">
      <ReadonlyPageEditor
        key={data.id}
        title={data.title}
        content={data.content}
        trailingSpace={false}
      />
    </div>
  );
}
