// BoswellOS page templates (AGPL-3.0).
// /templates: every template the person can see, with rename, replace and delete.
import { useMemo, useState } from "react";
import { Alert, Button, Container, Loader, Text, TextInput, Title } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DocumentTitle } from "@/components/ui/document-title";
import { TemplateIcon, TemplateSummaryText } from "./template-row";
import { TemplateManageMenu } from "./template-manage";
import { useTemplateList } from "./templates-queries";
import classes from "./templates.module.css";

export default function TemplatesPage() {
  const { t } = useTranslation();
  const list = useTemplateList();
  const [query, setQuery] = useState("");
  const items = list.data ?? [];
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.title.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <Container size={800} py="xl">
      <DocumentTitle title={t("Templates")} />
      <div className={classes.pageHead}>
        <Title order={1} size="h3">
          {t("Templates")}
        </Title>
        <TextInput
          placeholder={t("Search templates")}
          aria-label={t("Search templates")}
          leftSection={<IconSearch size={16} aria-hidden="true" />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: "1 1 220px", maxWidth: 320 }}
        />
      </div>

      {list.isLoading ? (
        <div className={classes.center} role="status" aria-live="polite">
          <Loader size="sm" aria-hidden="true" />
          <Text size="sm" c="dimmed">
            {t("Loading templates")}
          </Text>
        </div>
      ) : list.isError ? (
        <div className={classes.center}>
          <Alert color="red" role="alert" title={t("Could not load templates")}>
            {t("Check your connection and try again.")}
          </Alert>
          <Button variant="default" size="xs" onClick={() => list.refetch()}>
            {t("Try again")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className={classes.center}>
          <Text fw={500}>{t("No templates yet")}</Text>
          <Text size="sm" c="dimmed">
            {t("Open a page, choose Save as template from its menu, and it will show up here.")}
          </Text>
        </div>
      ) : shown.length === 0 ? (
        <div className={classes.center}>
          <Text size="sm" c="dimmed">
            {t("No template matches that search.")}
          </Text>
        </div>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none" }} aria-label={t("Templates")}>
          {shown.map((template) => (
            <li key={template.id} className={classes.card}>
              <Link to={`/templates/${template.id}`} className={classes.cardMain}>
                <TemplateIcon icon={template.icon} />
                <TemplateSummaryText template={template} />
              </Link>
              <TemplateManageMenu template={template} />
            </li>
          ))}
        </ul>
      )}
    </Container>
  );
}
