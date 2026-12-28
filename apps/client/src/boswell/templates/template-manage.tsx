// BoswellOS page templates (AGPL-3.0).
// Rename, replace and delete for one template, each in its own small window.
import { useEffect, useState } from "react";
import { ActionIcon, Alert, Button, Group, Menu, Modal, Stack, Text, TextInput, Textarea, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconDots, IconPencil, IconRefresh, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { usePageSearchQuery } from "@/features/search/queries/search-query";
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
  templateErrorMessage,
  type TemplateSummary,
} from "./templates-api";
import { useDeleteTemplate, useReplaceTemplate, useUpdateTemplate } from "./templates-queries";
import classes from "./templates.module.css";

type Which = "rename" | "replace" | "delete" | null;

export function TemplateManageMenu({
  template,
  onDeleted,
}: {
  template: TemplateSummary;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const [which, setWhich] = useState<Which>(null);
  if (!template.canManage || template.builtIn) return null;
  const close = () => setWhich(null);

  return (
    <>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="lg"
            aria-label={t("Actions for {{name}}", { name: template.title })}
          >
            <IconDots size={18} aria-hidden="true" />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setWhich("rename")}>
            {t("Rename")}
          </Menu.Item>
          <Menu.Item leftSection={<IconRefresh size={16} />} onClick={() => setWhich("replace")}>
            {t("Replace with a page")}
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => setWhich("delete")}>
            {t("Delete")}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      {which === "rename" && <RenameModal template={template} onClose={close} />}
      {which === "replace" && <ReplaceModal template={template} onClose={close} />}
      {which === "delete" && (
        <DeleteModal template={template} onClose={close} onDeleted={onDeleted} />
      )}
    </>
  );
}

function RenameModal({ template, onClose }: { template: TemplateSummary; onClose: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateTemplate();
  const [title, setTitle] = useState(template.title);
  const [description, setDescription] = useState(template.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const ok = title.trim().length > 0;

  const submit = async () => {
    if (!ok || update.isPending) return;
    setError(null);
    try {
      await update.mutateAsync({
        templateId: template.id,
        title: title.trim(),
        description: description.trim(),
      });
      notifications.show({ message: t("Template updated") });
      onClose();
    } catch (err) {
      setError(templateErrorMessage(err, t("Could not update the template. Try again.")));
    }
  };

  return (
    <Modal opened onClose={onClose} title={t("Rename template")} closeButtonProps={{ "aria-label": t("Close") }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Stack gap="sm">
          <TextInput
            label={t("Title")}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            maxLength={TITLE_MAX}
            required
            data-autofocus
          />
          <Textarea
            label={t("Description")}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            maxLength={DESCRIPTION_MAX}
            autosize
            minRows={2}
            maxRows={5}
          />
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={!ok} loading={update.isPending}>
              {t("Save")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ReplaceModal({ template, onClose }: { template: TemplateSummary; onClose: () => void }) {
  const { t } = useTranslation();
  const replace = useReplaceTemplate();
  const [query, setQuery] = useState("");
  const [debounced] = useDebouncedValue(query.trim(), 250);
  const [pageId, setPageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = usePageSearchQuery({ query: debounced, titleOnly: true });
  const pages = search.data ?? [];

  useEffect(() => setPageId(null), [debounced]);

  const submit = async () => {
    if (!pageId || replace.isPending) return;
    setError(null);
    try {
      await replace.mutateAsync({ templateId: template.id, pageId });
      notifications.show({ message: t("Template replaced") });
      onClose();
    } catch (err) {
      setError(templateErrorMessage(err, t("Could not replace the template. Try again.")));
    }
  };

  return (
    <Modal opened onClose={onClose} title={t("Replace with a page")} closeButtonProps={{ "aria-label": t("Close") }}>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("The template takes the icon and content of the page you pick and keeps its own title and description. Pages already made from it are not changed.")}
        </Text>
        <TextInput
          label={t("Find a page")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          data-autofocus
        />
        {search.isFetching ? (
          <div className={classes.center} role="status" aria-live="polite">
            <Loader size="sm" aria-hidden="true" />
            <Text size="sm" c="dimmed">{t("Searching")}</Text>
          </div>
        ) : search.isError ? (
          <Alert color="red" role="alert">{t("Search failed. Try again.")}</Alert>
        ) : debounced && pages.length === 0 ? (
          <Text size="sm" c="dimmed">{t("No pages found.")}</Text>
        ) : (
          <ul className={classes.scroll} style={{ maxHeight: 240 }} aria-label={t("Pages")}>
            {pages.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={classes.row}
                  aria-current={p.id === pageId ? "true" : undefined}
                  onClick={() => setPageId(p.id)}
                >
                  <span className={classes.rowIcon} aria-hidden="true">{p.icon || ""}</span>
                  <span className={classes.rowText}>
                    <span className={classes.rowTitle}>{p.title || t("Untitled")}</span>
                    {p.space?.name && <Text size="xs" c="dimmed">{p.space.name}</Text>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button onClick={submit} disabled={!pageId} loading={replace.isPending}>
            {t("Replace template")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function DeleteModal({
  template,
  onClose,
  onDeleted,
}: {
  template: TemplateSummary;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteTemplate();
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setError(null);
    try {
      await remove.mutateAsync(template.id);
      notifications.show({ message: t("Template deleted") });
      onClose();
      onDeleted?.();
    } catch (err) {
      setError(templateErrorMessage(err, t("Could not delete the template. Try again.")));
    }
  };

  return (
    <Modal opened onClose={onClose} title={t("Delete template")} closeButtonProps={{ "aria-label": t("Close") }}>
      <Stack gap="sm">
        <Text size="sm">
          {t("Delete the template {{name}}? Pages already made from it stay as they are.", {
            name: `"${template.title}"`,
          })}
        </Text>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button color="red" onClick={confirm} loading={remove.isPending}>
            {t("Delete template")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
