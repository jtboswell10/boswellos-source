// BoswellOS page templates (AGPL-3.0).
// One picker for every entry point: search, list, read-only preview, "Use template".
// On a narrow screen the list and the preview are two steps instead of two columns.
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Loader, Modal, Text, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconArrowLeft, IconSearch } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { TemplateIcon, TemplateSummaryText } from "./template-row";
import { TemplatePreview } from "./template-preview";
import { useTemplateList } from "./templates-queries";
import type { TemplateSummary } from "./templates-api";
import classes from "./templates.module.css";

export interface TemplatePickerProps {
  opened: boolean;
  onClose: () => void;
  /** Shows that space's own templates beside the workspace-wide ones. */
  spaceId?: string;
  /** Return false to keep the picker open (for example when the use failed). */
  onUse: (template: TemplateSummary) => Promise<boolean | void> | boolean | void;
}

export function TemplatePicker({ opened, onClose, spaceId, onUse }: TemplatePickerProps) {
  const { t } = useTranslation();
  const narrow = !!useMediaQuery("(max-width: 48em)");
  const list = useTemplateList(spaceId, opened);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [step, setStep] = useState<"list" | "preview">("list");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setQuery("");
    setSelectedId(null);
    setStep("list");
    setBusy(false);
  }, [opened]);

  const items = list.data ?? [];
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.description ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  // Two columns: show something on the right as soon as there is a list.
  useEffect(() => {
    if (narrow || selectedId || shown.length === 0) return;
    setSelectedId(shown[0].id);
  }, [narrow, selectedId, shown]);

  const selected = items.find((i) => i.id === selectedId) ?? null;

  const choose = (template: TemplateSummary) => {
    setSelectedId(template.id);
    if (narrow) setStep("preview");
  };

  const use = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const result = await onUse(selected);
      if (result !== false) onClose();
    } finally {
      setBusy(false);
    }
  };

  const showList = !narrow || step === "list";
  const showPreview = !narrow || step === "preview";

  const listPane = (
    <div className={`${classes.listPane} ${narrow ? classes.listPaneNarrow : ""}`}>
      <TextInput
        placeholder={t("Search templates")}
        aria-label={t("Search templates")}
        leftSection={<IconSearch size={16} aria-hidden="true" />}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        data-autofocus={!narrow || undefined}
      />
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
        <ul className={classes.scroll} aria-label={t("Templates")}>
          {shown.map((template) => (
            <li key={template.id}>
              <button
                type="button"
                className={classes.row}
                aria-current={template.id === selectedId ? "true" : undefined}
                onClick={() => choose(template)}
              >
                <TemplateIcon icon={template.icon} />
                <TemplateSummaryText template={template} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const previewPane = (
    <div className={classes.previewPane}>
      {selected ? (
        <>
          <div className={classes.previewBody}>
            <TemplatePreview templateId={selected.id} />
          </div>
          <div className={classes.previewBar}>
            {narrow ? (
              <Button
                variant="default"
                leftSection={<IconArrowLeft size={16} aria-hidden="true" />}
                onClick={() => setStep("list")}
              >
                {t("Back to templates")}
              </Button>
            ) : (
              <Text size="sm" c="dimmed" lineClamp={1} style={{ flex: 1, minWidth: 0 }}>
                {selected.title}
              </Text>
            )}
            <Button onClick={use} loading={busy} aria-label={t("Use template {{name}}", { name: selected.title })}>
              {t("Use template")}
            </Button>
          </div>
        </>
      ) : (
        <div className={classes.center}>
          <Text size="sm" c="dimmed">
            {t("Pick a template to see what is in it.")}
          </Text>
        </div>
      )}
    </div>
  );

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("New from template")}
      size={narrow ? "100%" : 920}
      fullScreen={narrow}
      closeButtonProps={{ "aria-label": t("Close") }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={`${classes.picker} ${narrow ? classes.pickerNarrow : ""}`}>
        {showList && listPane}
        {showPreview && previewPane}
      </div>
    </Modal>
  );
}
