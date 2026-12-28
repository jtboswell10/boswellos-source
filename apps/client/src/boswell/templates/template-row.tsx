// BoswellOS page templates (AGPL-3.0).
import { Badge, Text } from "@mantine/core";
import { IconTemplate } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { TemplateSummary } from "./templates-api";
import classes from "./templates.module.css";

export function TemplateIcon({ icon }: { icon: string | null }) {
  return (
    <span className={classes.rowIcon} aria-hidden="true">
      {icon ? icon : <IconTemplate size={18} stroke={1.75} style={{ verticalAlign: "middle" }} />}
    </span>
  );
}

export function useScopeLabel() {
  const { t } = useTranslation();
  return (template: TemplateSummary) => {
    if (template.builtIn) return t("Built in");
    if (!template.spaceId) return t("Everyone");
    return template.spaceName || t("This space");
  };
}

/** Title, description and where it lives. Shared by the picker and the templates page. */
export function TemplateSummaryText({ template }: { template: TemplateSummary }) {
  const scopeLabel = useScopeLabel();
  return (
    <span className={classes.rowText}>
      <span className={classes.rowTitle}>{template.title || "Untitled"}</span>
      {template.description && (
        <Text size="xs" c="dimmed" lineClamp={2}>
          {template.description}
        </Text>
      )}
      <span className={classes.rowMeta}>
        <Badge size="xs" variant="light" color={template.builtIn ? "gray" : "blue"}>
          {scopeLabel(template)}
        </Badge>
        {template.creatorName && (
          <Text size="xs" c="dimmed">
            {template.creatorName}
          </Text>
        )}
      </span>
    </span>
  );
}
